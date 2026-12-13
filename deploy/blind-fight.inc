    root /var/www/blind-fight-v5;
    add_header Cross-Origin-Opener-Policy same-origin always;
    add_header Cross-Origin-Embedder-Policy credentialless always;
    add_header Cache-Control no-cache always;
    location = / {
        try_files /index.html =404;
    }
    location = /index.html { return 302 /$is_args$args; }
    location = /practice/ { return 302 /?practice=1&lat=0; }
    location = /standard/ { return 302 /$is_args$args; }
    location = /sepolia/ { return 302 /$is_args$args; }
    location = /gas/fund {
        limit_except POST { deny all; }
        client_max_body_size 1k;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Host $host;
        proxy_pass http://127.0.0.1:21877/fund;
        proxy_read_timeout 40s;
        proxy_next_upstream off;
        access_log off;
    }
    location = /health {
        proxy_pass http://127.0.0.1:21876/health;
    }
    location = /v5/ws {
        proxy_pass http://127.0.0.1:21876/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
        proxy_buffering off;
    }
    # Previously loaded pages can finish their matches after a graceful reload.
    location = /ws {
        proxy_pass http://127.0.0.1:18787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
        proxy_buffering off;
    }
    location /assets/ {
        try_files $uri @prior_client;
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header Cross-Origin-Opener-Policy same-origin always;
        add_header Cross-Origin-Embedder-Policy credentialless always;
    }
    location @prior_client {
        root /var/www/rounds-d13;
        try_files $uri @earlier_assets;
    }
    location @earlier_assets {
        root /var/www/rounds-play;
        try_files $uri =404;
    }
    location / { try_files $uri =404; }
