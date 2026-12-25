FROM node:24-alpine AS build
WORKDIR /repo
RUN npm install -g pnpm@10.33.2
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/
# "isolated" installs only what the API needs; the repo default (hoisted) would add the mobile app.
RUN pnpm install --frozen-lockfile --config.node-linker=isolated --filter @tams/api
COPY apps/api apps/api
RUN pnpm --filter @tams/api build \
  && CI=true pnpm install --frozen-lockfile --offline --prod --config.node-linker=isolated --filter @tams/api

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /repo/apps/api
COPY --from=build /repo/node_modules /repo/node_modules
COPY --from=build /repo/apps/api/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/migrations ./migrations
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/main.js"]
