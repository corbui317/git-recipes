import { openDb } from './db.ts';
import { runOwner } from './owner.ts';

const { out, code } = runOwner(openDb(process.env.DB_PATH ?? './data/git-recipes.db'), process.argv.slice(2), process.env);
console.log(out);
process.exit(code);
