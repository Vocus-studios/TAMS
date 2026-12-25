#!/usr/bin/env node
// Attacks one academy from inside another. Usage: node infra/verify-isolation.mjs <a> <b>
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';

const [a, b] = process.argv.slice(2);
if (!a || !b) { console.error('Usage: node infra/verify-isolation.mjs <academy> <other academy>'); process.exit(1); }
const inspect = (name) => JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0];
const container = (slug, service) => `tams-${slug}-${service}-1`;
const addresses = (slug, service) => Object.values(inspect(container(slug, service)).NetworkSettings.Networks).map((n) => n.IPAddress);

/** Tries a TCP connection from inside a container. */
const reaches = (from, host, port) => spawnSync('docker', ['exec', from, 'node', '-e',
  `const s=require('net').connect(${port},'${host}');s.setTimeout(2000);s.on('connect',()=>process.exit(0));s.on('error',()=>process.exit(1));s.on('timeout',()=>process.exit(1))`]).status === 0;

const http = (slug, path, { method = 'GET', body, token } = {}) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port: 8100, path, method, headers: {
    Host: `${slug}.tams.localhost:8100`, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) } }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
  });
  req.on('error', reject); req.end(body && JSON.stringify(body));
});

let failures = 0;
const check = (what, ok) => { console.log(`${ok ? 'pass' : 'FAIL'}  ${what}`); if (!ok) failures++; };

const apiA = container(a, 'api');
check(`${a}'s API reaches its own database`, reaches(apiA, 'db', 5432));
for (const ip of addresses(b, 'db')) check(`${a}'s API cannot reach ${b}'s database (${ip})`, !reaches(apiA, ip, 5432));
for (const ip of addresses(b, 'api')) check(`${a}'s API cannot reach ${b}'s API (${ip})`, !reaches(apiA, ip, 3000));
check(`${a}'s API cannot find ${b}'s API by name`, !reaches(apiA, `tams-${b}-api`, 3000));

const nets = (n) => new Set(Object.keys(inspect(n).NetworkSettings.Networks));
const [netsA, netsB] = [nets(apiA), nets(container(b, 'api'))];
check('the two APIs share no network', [...netsA].every((n) => !netsB.has(n)));
check('the gateway is on no data network', [...nets('tams-gateway')].every((n) => !n.endsWith('_data')));
for (const s of [a, b]) {
  check(`${s}'s database publishes no port`, Object.values(inspect(container(s, 'db')).NetworkSettings.Ports).every((p) => !p));
  const api = inspect(container(s, 'api'));
  check(`${s}'s API is non-root, read-only and has no capabilities`, api.Config.User === 'node' && api.HostConfig.ReadonlyRootfs && api.HostConfig.CapDrop?.includes('ALL'));
}
const role = execFileSync('docker', ['exec', container(a, 'db'), 'psql', '-U', 'postgres', '-Atc', "SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname='tams'"], { encoding: 'utf8' }).trim();
check("the API's database role is not a superuser", role === 'f');

const account = JSON.parse(readFileSync(new URL(`./tenants/${a}/demo-accounts.json`, import.meta.url)))[0];
const login = (slug) => http(slug, '/v1/auth/login', { method: 'POST', body: { identifier: account.email, password: account.password, remember: false } });
const signedIn = await login(a);
check(`${a}'s admin signs in at ${a}`, signedIn.status === 200);
check(`${a}'s token works at ${a}`, (await http(a, '/v1/me', { token: signedIn.body.accessToken })).status === 200);
check(`${a}'s token is refused at ${b}`, (await http(b, '/v1/me', { token: signedIn.body.accessToken })).status === 401);
check(`${a}'s password is refused at ${b}`, (await login(b)).status === 401);
check('an unknown academy gets a 502, not another academy', (await http('nobody', '/v1/academy')).status === 502);
await http(a, '/v1/auth/logout', { method: 'POST', token: signedIn.body.accessToken });

console.log(failures ? `\n${failures} checks failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
