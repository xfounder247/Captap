# Put OneTap on an Ubuntu VPS (private test)

Test mode shows sign-in codes on screen, so the site is locked behind one extra password. Do not remove it, and use only test data.
Replace `onetap.example.com`, `YOURNAME` and `YOURUSER` with your own. Commands assume you are root.

## 1. DNS
In your domain settings add an `A` record for the subdomain `onetap` pointing to the VPS IP.

## 2. Install tools (skip any you already have)
    apt update
    apt install -y git docker.io docker-compose-v2 nginx apache2-utils certbot python3-certbot-nginx

## 3. Get the code
For a private repository, create a read-only deploy key:

    ssh-keygen -t ed25519 -f ~/.ssh/onetap -N ""
    cat ~/.ssh/onetap.pub

Add that line in GitHub: repository, Settings, Deploy keys. Then:

    GIT_SSH_COMMAND="ssh -i ~/.ssh/onetap" git clone git@github.com:YOURNAME/onetap.git /opt/onetap
    cd /opt/onetap
    git config core.sshCommand "ssh -i ~/.ssh/onetap"

## 4. Settings
    cp .env.example .env
    openssl rand -hex 24     # use as DB_PASSWORD
    openssl rand -hex 32     # use as JWT_SECRET
    nano .env

Set `DB_PASSWORD`, `JWT_SECRET` and `ADMIN_PHONE`. If port 3000 is taken (`ss -ltnp | grep :3000`), add `APP_PORT=3001`.

## 5. Start
    docker compose up -d --build
    docker compose logs app      # should say "OneTap running"

## 6. Password, then web address
    htpasswd -c /etc/nginx/onetap.htpasswd YOURUSER
    nano /etc/nginx/sites-available/onetap

Paste this (use 3001 if you changed the port):

    server {
        listen 80;
        server_name onetap.example.com;
        auth_basic "OneTap test";
        auth_basic_user_file /etc/nginx/onetap.htpasswd;
        location / { proxy_pass http://127.0.0.1:3000; }
    }

Then:

    ln -s /etc/nginx/sites-available/onetap /etc/nginx/sites-enabled/
    nginx -t && systemctl reload nginx
    certbot --nginx -d onetap.example.com

This adds a new Nginx file and leaves your other sites' files alone. Run `nginx -t` before every reload.

## Update after a code change
    cd /opt/onetap && git pull && docker compose up -d --build

## Back up the database
    docker compose exec -T db pg_dump -U postgres onetap > ~/onetap-$(date +%F).sql

## Before real customers
Connect an SMS provider, set `NODE_ENV=production`, swap in the `pg` database package, schedule backups, then remove the extra password.
