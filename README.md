# SmartEOI

Production-oriented React, Express, and Azure SQL application for the SmartEOI EOI workflow.

## Setup

1. Copy `server/.env.example` to `server/.env`.
2. Enter the Azure SQL credentials and generated JWT secrets in `server/.env`.
3. Run `npm install` in `server` and `client`.
4. Start the API with `npm run dev` in `server`.
5. Start the UI with `npm run dev` in `client`.

No database password or JWT secret is committed.

## Database safety

- The application does not create or replace `dbo.EOI_Applications`.
- Existing records are not modified by application startup.
- Authentication migration `database/migrations/001_auth.sql` only creates missing authentication objects.
- Apply migrations using an authorized Azure SQL migration process after backing up the database.
