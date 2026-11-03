# Stage 1: Build source
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Cài đặt OpenSSL cần thiết cho Prisma
RUN apt-get update -y && apt-get install -y openssl

COPY package*.json ./
COPY prisma ./prisma/

# Cài đặt dependencies (bỏ qua kiểm tra engine nghiêm ngặt khi build)
RUN npm ci

COPY . .

# Build ứng dụng
RUN npm run build

# Loại bỏ devDependencies để làm nhẹ container
RUN npm prune --omit=dev

# Stage 2: Production runner
FROM node:22-bookworm-slim AS runner

WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma

EXPOSE 3000

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/src/main.js"]
