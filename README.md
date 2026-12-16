# Travel Memory — AWS deployment

Travel Memory is a React and Express application backed by MongoDB. This guide describes a repeatable deployment on AWS with private application instances, two load balancers, and Cloudflare DNS. Replace every value in angle brackets with values from your AWS account and DNS provider. The included source is in [`TravelMemory-main`](TravelMemory-main/).

## Architecture

```mermaid
flowchart LR
  Visitor[Browser] --> DNS[Cloudflare DNS and TLS]
  DNS --> ALBweb[Public Application Load Balancer]
  ALBweb --> FE1[Frontend EC2 in AZ 1\nNginx + React build]
  ALBweb --> FE2[Frontend EC2 in AZ 2\nNginx + React build]
  FE1 -->|/api/*| ALBapi[Internal Application Load Balancer]
  FE2 -->|/api/*| ALBapi
  ALBapi --> BE1[Backend EC2 in AZ 1\nNode + Express]
  ALBapi --> BE2[Backend EC2 in AZ 2\nNode + Express]
  BE1 --> DB[(MongoDB Atlas or managed MongoDB)]
  BE2 --> DB
```

The public load balancer accepts web traffic. Nginx serves the React build and forwards `/api/` requests to the internal API load balancer, which distributes them to the backend instances. MongoDB is external to the EC2 instances so replacing or scaling an instance does not remove application data. Keep the backend and database off the public internet.

## 1. Prepare MongoDB and AWS networking

1. Create a MongoDB database and a database user with access only to the application database. Add the backend instances' outbound IP path to the database network allowlist (or use private connectivity where available). Keep the connection string out of source control.
2. Create a VPC with at least two Availability Zones, public subnets for the public ALB, and private subnets for backend EC2 instances and the internal ALB. Frontend EC2 can be in private subnets too; allow outbound package access through a NAT gateway or bake dependencies into an image.
3. Create security groups with these relationships:

| Resource | Inbound rule |
| --- | --- |
| Public ALB | TCP 80 and 443 from the internet |
| Frontend instances | TCP 80 from the public ALB security group; SSH only from a trusted admin IP or use Systems Manager |
| Internal API ALB | TCP 3001 from the frontend instance security group |
| Backend instances | TCP 3001 from the internal API ALB security group; admin access through Systems Manager |

Do not expose MongoDB or the Node port to `0.0.0.0/0`. Prefer Systems Manager Session Manager over public SSH access.

## 2. Deploy the backend

Use an Ubuntu or Amazon Linux EC2 image in a private subnet. Install a supported Node.js LTS release, then place the application on the instance (or build and deploy an immutable artifact):

```bash
git clone <your-repository-url>
cd <repository>/TravelMemory-main/backend
npm ci --omit=dev
```

Create an environment file readable only by the service account (`chmod 600 .env`):

```dotenv
PORT=3001
NODE_ENV=production
MONGO_URI=mongodb+srv://<db-user>:<encoded-password>@<cluster>/<database>?retryWrites=true&w=majority
```

Run Node under `systemd`, PM2, or a container supervisor so it restarts after a crash or reboot. For a systemd unit, set `WorkingDirectory` to the backend directory, `ExecStart` to the installed Node binary and `index.js`, and `User` to a dedicated non-root service account. Do not put secrets in the unit file or commit `.env`.

The API listens on port 3001 and provides `GET /health` for the target group health check. Create an internal Application Load Balancer and an IP/instance target group on port 3001 with health check path `/health`; register both backend instances. Configure its listener to forward to that target group.

## 3. Build and serve the frontend

On a build host or in CI, install dependencies and make a production build:

```bash
cd <repository>/TravelMemory-main/frontend
npm ci
REACT_APP_BACKEND_URL=/api npm run build
```

`REACT_APP_BACKEND_URL` is embedded at build time. The default in `src/url.js` is `/api`, so rebuild only if you deliberately use a different API origin. Copy the contents of `build/` to the Nginx document root on each frontend instance. Configure Nginx:

```nginx
server {
    listen 80;
    server_name _;
    root /var/www/travel-memory;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /api/ {
        proxy_pass http://<internal-api-alb-dns-name>:3001/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

The trailing slash on `proxy_pass` strips the `/api/` prefix, so `/api/trip` reaches the Express `/trip` route. Use the internal ALB DNS name, not an individual backend IP. Configure the public ALB with a target group on port 80 and health check path `/`; register both frontend instances.

## 4. Scale and verify

Create launch templates and Auto Scaling Groups for frontend and backend instances across at least two Availability Zones. Attach each group to its corresponding target group. Set minimum, desired, and maximum capacity based on expected demand; add a target tracking policy only after observing CPU or request load. Enable ALB health checks and EC2 health checks. Keep deployment configuration and application artifacts identical across instances.

Verify before adding DNS:

```bash
curl -i http://<public-alb-dns-name>/
curl -i http://<public-alb-dns-name>/api/health
```

The first request should return the React page and the second should return JSON with `status: ok`. Also create and retrieve a trip through the UI to confirm the API and database path. Check target health, Nginx logs, the Node service logs, and ALB access logs if requests fail.

## 5. Configure Cloudflare and HTTPS

1. Add the domain to Cloudflare and update the registrar's nameservers to the assigned Cloudflare nameservers.
2. Create a `CNAME` for the chosen host (for example, `travel.example.com`) pointing to the **public ALB DNS name**. Add another `CNAME` for `www` if desired. A CNAME cannot coexist with other records at the same name. For a zone apex, use Cloudflare CNAME flattening or a supported ALIAS record rather than putting an EC2 instance IP in DNS; ALB addresses can change.
3. Configure an ACM certificate for the public hostname in the same AWS region as the ALB, validate it with DNS, and add an HTTPS (443) listener that forwards to the frontend target group. Redirect HTTP (80) to HTTPS.
4. Set Cloudflare SSL/TLS mode to **Full (strict)** after the ALB certificate is active. Proxy the record through Cloudflare if desired. Do not use Flexible mode for an origin that supports HTTPS.
5. Browse to `https://<your-hostname>` and repeat the API and trip create/read checks.

An A record points to a fixed IPv4 address, while an ALB exposes a DNS name. For a resilient ALB deployment, use the CNAME/flattened CNAME to the ALB instead of pinning DNS to one EC2 public IP.

## 6. Operational checklist

- Store database credentials in AWS Systems Manager Parameter Store or Secrets Manager; rotate them and grant access only to the backend role.
- Restrict security group sources by security group, enable IMDSv2, patch instances, and use a non-root service account.
- Enable ALB access logs, CloudWatch metrics and alarms, and centralized application logs. Back up the database and test restoration.
- Use rolling or instance refresh deployments, and confirm target health before terminating old instances.
- Keep `.env`, private keys, and account-specific hostnames out of Git. The frontend URL is public configuration and should point to the API path or API hostname only.

## Deployment evidence

The screenshots below are examples from the supplied project materials. AWS console layouts and resource IDs will differ by account; capture your own console views after completing the steps if evidence of your deployment is required.

### Network security groups

![Example security group configuration](https://github.com/user-attachments/assets/4f96cb85-2606-405b-9616-d9a2b38c2c7b)

### Application load balancer target configuration

![Example load balancer configuration](https://github.com/user-attachments/assets/740d190f-60a1-48cd-a03b-683c75f81919)

### Auto Scaling groups

![Example Auto Scaling configuration](https://github.com/user-attachments/assets/46842250-7ffb-40c8-9ad7-d11653e036b8)

### Cloudflare DNS

![Example Cloudflare DNS configuration](https://github.com/user-attachments/assets/f968503c-8c1c-400c-828e-1ce992bfdb31)

## Architecture diagram source

An editable draw.io file is available at [`deployment-architecture.drawio`](deployment-architecture.drawio). Open it in diagrams.net and update resource labels to match your account.
