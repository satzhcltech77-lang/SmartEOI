require('dotenv').config();
const app = require('./src/app');

const port = process.env.PORT ? Number(process.env.PORT) : 5001;
app.listen(port, '0.0.0.0', () => {
  console.log(`SmartEOI API listening on port ${port}`);
});

