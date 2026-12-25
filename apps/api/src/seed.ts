/** Creates accounts from JSON on stdin: [{ fullName, email, role, password }]. Existing emails are skipped. */
import { text } from 'node:stream/consumers';
import { sql } from 'kysely';
import { Pool } from 'pg';
import { hashPassword } from './auth/auth.service';
import { loadConfig } from './config';
import { Db } from './db';

async function main() {
  const db = new Db(new Pool({ connectionString: loadConfig().databaseUrl }));
  const people = JSON.parse(await text(process.stdin));
  for (const p of people) {
    const row = await db
      .insertInto('users')
      .values({ full_name: p.fullName, email: p.email, username: null, role: p.role, password_hash: await hashPassword(p.password) })
      .onConflict((oc) => oc.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (p.role === 'player') {
      // A player account is only useful with a profile behind it.
      await db.insertInto('players')
        .columns(['user_id', 'full_name', 'date_of_birth'])
        .expression(db.selectFrom('users').select(['id', 'full_name', sql<string>`date '2012-05-14'`.as('dob')]).where('email', '=', p.email))
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
    console.log(`${row ? 'created' : 'exists '} ${p.role} ${p.email}`);
  }
  await db.pool.end();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
