import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, configureApp } from './app';
import { CONFIG, Config } from './config';
import { Db, migrate } from './db';

async function main() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  await migrate(app.get(Db).pool);
  await app.listen(app.get<Config>(CONFIG).port, '0.0.0.0');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
