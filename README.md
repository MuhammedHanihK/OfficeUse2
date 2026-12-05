# Office CRM

A private, role-based customer relationship management app for an office team. The first version includes customer registration and visit history, tasks with SOP checklists, private document storage, staff accounts, sign-in records, audit activity, and an Excel customer export.

## Requirements

- Node.js 20 or newer and npm
- MongoDB Community Server, MongoDB Atlas, or another MongoDB deployment

## Project structure

- `frontend/` contains the Vite/React application.
- `backend/` contains the Express API.
- Root-level `package.json` provides scripts for both apps; `.env` configures the API.

## Run locally

1. Install and start MongoDB Community Server. For a local database, the connection address is `mongodb://127.0.0.1:27017/office-crm`.
2. Copy `.env.example` to `.env`.
3. Set `MONGODB_URI`, a random `JWT_SECRET` of at least 32 characters, and a strong `BOOTSTRAP_PASSWORD` of at least 12 characters. Choose the initial super-admin email and name.
4. Install Node.js 20 or newer, then install packages with `npm install`.
5. Start the API and frontend with `npm run dev`.
6. Open `http://localhost:5173` and sign in with the bootstrap credentials.

The first server start creates the super-admin account if that email does not already exist. The initial super-admin must change the bootstrap password at first sign-in. Keep `.env` private. Uploaded customer files are stored under `uploads/`, are not publicly served, and should be backed up securely. The API accepts PDF, JPG and PNG files up to 10 MB. Check `http://localhost:4000/api/health` for the database connection status.

## Roles

- **Super admin:** creates admins and staff, manages staff, sees reports, and reviews the audit log.
- **Admin:** creates and manages staff, customers and SOPs, and monitors visits and tasks.
- **Staff:** sees their assigned customers, records visits, manages their tasks and uploads files for their customers.

Staff accounts receive a temporary password and must change it at first sign-in. Passwords are hashed with bcrypt; the app does not use a name-and-birth-year password formula.

## Deployment notes

Use HTTPS, a strong unique JWT secret, MongoDB access controls, restricted CORS, and private persistent storage for `uploads/`. Configure encrypted off-site backups and a retention policy before storing real customer information. This initial version keeps uploaded files on the API server; use private object storage for a multi-server or high-availability deployment.
