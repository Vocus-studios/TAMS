#!/usr/bin/env node
// Prepares each state in a visible browser and asks a person to judge it. Usage: pnpm qa:walk
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { chromium, devices } from '@playwright/test';

const accounts = JSON.parse(readFileSync(new URL('../../infra/tenants/titan/demo-accounts.json', import.meta.url)));
const ask = createInterface({ input: process.stdin, output: process.stdout });
const browser = await chromium.launch({ headless: false, channel: process.env.QA_CHANNEL });
const page = await (await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:8081' })).newPage();
const results = [];
const judge = async (question) => {
  const answer = (await ask.question(`\n${question}\n  y = yes, anything else = what is wrong: `)).trim();
  results.push(`${answer === 'y' ? 'pass' : 'FAIL'}  ${question}${answer === 'y' ? '' : `\n      ${answer}`}`);
};
const signIn = async ({ email, password }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Academy code').fill('titan');
  await page.getByLabel('Email or username').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
};

await page.goto('/sign-in');
await judge('Sign-in: does the photo look sharp and professional, and is the first thing to do obvious?');
await signIn({ email: 'nobody@titan.test', password: 'wrong-password' });
await page.getByRole('alert').waitFor();
await judge('Wrong details: is the message visible, polite and clear about what to do?');
for (const account of accounts) {
  await signIn(account);
  await page.getByRole('heading', { name: account.fullName }).waitFor();
  await judge(`${account.role}: does the photo suit this person, and is every word on the screen useful to them?`);
  await page.getByRole('button', { name: 'Sign out of this device' }).click();
  await page.getByRole('heading', { name: 'Sign in to your academy' }).waitFor();
}
// The administrator's screens, first in English and then in Arabic.
await signIn(accounts.find((a) => a.role === 'admin'));
await page.getByRole('link', { name: 'Players', exact: true }).waitFor();
for (const language of ['en', 'ar']) {
  await page.evaluate((l) => localStorage.setItem('tams.language', l), language);
  for (const [path, question] of [
    ['/players', 'is it obvious how to find one player among hundreds?'],
    ['/players/new', 'would you know what to type in every field, and why the medical notes are asked for?'],
    ['/teams', 'can you open a team, add a player and mark one injured without help?'],
    ['/calendar', 'can you tell at a glance what happens this week, and find another week?'],
    ['/calendar?view=month', 'is it clear what the small numbers mean, and that a day can be pressed?'],
    ['/calendar/new', 'would you know how to type the date and the times, and what the weekly repeat does?'],
    ['/notifications', 'do you see at once which ones are new and what each one asks of you?'],
    ['/notifications/new', 'is it clear who will get this message before you send it?'],
    ['/notifications/sent', 'could you find out whether one parent was told about one change?'],
    ['/notifications/settings', 'is it clear what is always sent and what you can switch off?'],
    ['/sports', 'is the difference between archiving and deleting clear before you press either?'],
  ]) {
    await page.goto(path);
    await page.getByRole('heading').first().waitFor();
    await judge(`${language} ${path}: ${question}${language === 'ar' ? ' Is every Arabic word one your academy would use?' : ''}`);
  }
}
await browser.close();
ask.close();
const report = `Semi-automated walk, ${new Date().toISOString()}\n\n${results.join('\n')}\n`;
mkdirSync(new URL('./reports/', import.meta.url), { recursive: true });
writeFileSync(new URL(`./reports/${Date.now()}.txt`, import.meta.url), report);
console.log(`\n${report}`);
