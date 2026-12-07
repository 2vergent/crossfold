const port = Number(process.env.PORT ?? 3000);
const databaseUrl = process.env.DATABASE_URL;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port.');
}

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required. Copy .env.example to .env and set the local database values.');
}

export const config = {
  databaseUrl,
  host: '0.0.0.0',
  port
};
