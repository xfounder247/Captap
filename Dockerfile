FROM node:24-alpine
WORKDIR /app
COPY . .
ENV HOST=0.0.0.0
USER node
CMD ["node","--experimental-strip-types","backend/src/server.ts"]
