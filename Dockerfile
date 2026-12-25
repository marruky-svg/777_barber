# 1. Compila o TypeScript.
FROM node:22-bookworm-slim AS compilar
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# 2. Só as dependências de produção.
FROM node:22-bookworm-slim AS dependencias
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# 3. Imagem final. Os ficheiros são do root: a app, que corre como "node", não os consegue alterar.
FROM node:22-bookworm-slim
ENV NODE_ENV=production ENDERECO=0.0.0.0 PORTA=3000
WORKDIR /app
COPY package.json ./
COPY --from=dependencias /app/node_modules ./node_modules
COPY --from=compilar /app/dist ./dist
COPY migracoes ./migracoes
COPY public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/saude').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/servidor.js"]
