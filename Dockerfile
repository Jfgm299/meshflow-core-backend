FROM node:22.13.0-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM node:22.13.0-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./
COPY nest-cli.json tsconfig*.json ./
COPY src ./src
EXPOSE 3000
CMD ["npm", "run", "start:dev"]
