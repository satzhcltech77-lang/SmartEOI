const sql = require('mssql');

const config = {
  server: process.env.DB_SERVER,
  port: Number(process.env.DB_PORT || 1433),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  options: {
    encrypt: String(process.env.DB_ENCRYPT || 'true').toLowerCase() === 'true',
    trustServerCertificate: String(process.env.DB_TRUST_SERVER_CERTIFICATE || 'false').toLowerCase() === 'true'
  },
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 }
};

let poolPromise;

function getPool() {
  if (!config.server || !config.database || !config.user || !config.password) {
    const error = new Error('Azure SQL environment variables are not configured');
    error.status = 503;
    error.code = 'SQL_CONFIG_MISSING';
    throw error;
  }
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(config).connect()
      .then(pool => {
        console.log('Azure SQL connected successfully');
        return pool;
      })
      .catch(error => {
        poolPromise = undefined;
        console.error('Azure SQL connection failed:', error.message);
        error.status = 503;
        error.code = 'SQL_UNAVAILABLE';
        throw error;
      });
  }
  return poolPromise;
}

module.exports = { sql, getPool };
