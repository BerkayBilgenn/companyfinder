import { createConfig } from '../src/config.js';
import { LeadStore } from '../src/db.js';

const config = createConfig();
const db = new LeadStore(config.dbPath);
db.close();
console.log(`Veritabanı hazır: ${config.dbPath}`);
