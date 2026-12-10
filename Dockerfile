# 死锁实验室 - Docker 多阶段构建
# AI 使用说明：本文件由 AI 辅助完成，人工审查

# 阶段一：构建静态站点
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# 阶段二：用 nginx 托管构建产物
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
