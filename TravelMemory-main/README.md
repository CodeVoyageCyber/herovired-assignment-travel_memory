# Travel Memory

This folder contains the React frontend and Express backend used by the Travel Memory deployment.

For AWS setup, networking and security group rules, Nginx configuration, load balancing, Cloudflare DNS, HTTPS, and the editable draw.io architecture diagram, see the [deployment guide](../README.md).

## Local development

### Backend

Create `backend/.env`:

```dotenv
PORT=3001
MONGO_URI=mongodb://127.0.0.1:27017/travelmemory
```

Then start the API:

```bash
cd backend
npm install
node index.js
```

The API routes are `/trip`, `/trip/:id`, and `/health`.

### Frontend

```bash
cd frontend
npm install
npm start
```

The frontend uses `/api` by default. For local development, set `REACT_APP_BACKEND_URL` in `frontend/.env` to the backend origin (for example, `http://localhost:3001`) and restart the development server.
