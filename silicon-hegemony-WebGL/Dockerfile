# Pure static Nginx frontend (zero backend runtime, zero API routes, zero secrets)
# Built locally via `STATIC_EXPORT=1 npm --prefix silicon-hegemony-WebGL run build` into `silicon-hegemony-WebGL/out`
FROM nginx:1.25-alpine

COPY silicon-hegemony-WebGL/nginx.conf /etc/nginx/conf.d/default.conf
COPY silicon-hegemony-WebGL/out /usr/share/nginx/html/silicon-hegemony

EXPOSE 80
