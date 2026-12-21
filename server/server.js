require('dotenv').config();
const app = require('./src/app');

const port = Number(process.env.PORT || 5001);
app.listen(port, () => {
  console.log(`SmartEOI API listening on port ${port}`);
});

