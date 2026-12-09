# The Next.js app. Two stages: build with dev dependencies, run without them.
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Dependencies first, so a code change does not reinstall them.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# NODE_ENV stays unset here: the build needs the dev dependencies it just
# installed. The runtime stage sets it to production.
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.js ./next.config.js
COPY --from=build /app/lib/securityHeaders.cjs ./lib/securityHeaders.cjs

# Not root: the app needs no write access to its own image.
USER node
EXPOSE 3000
CMD ["npm", "run", "start"]
