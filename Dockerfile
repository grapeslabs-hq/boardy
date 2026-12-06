# Plain Node: the server and the browser app have no npm dependencies and no build step.
FROM node:26.14.0-alpine@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATA_DIR=/data
COPY package.json ./
COPY server ./server
COPY public ./public
# Alpine ships a stub sendmail that cannot deliver anything. Without it Boardy knows it has no email
# and shows invitation links to copy instead.
RUN rm -f /usr/sbin/sendmail && mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# node directly (not npm), so SIGTERM reaches the server
CMD ["node", "server/index.js"]
