    root /var/www/blind-fight-league;
    gzip_static on;
    gzip_vary on;
    location = /encrypt.worker.js {
        try_files $uri =404;
        add_header Cache-Control "public, max-age=120, must-revalidate";
        add_header Cross-Origin-Opener-Policy same-origin always;
        add_header Cross-Origin-Embedder-Policy credentialless always;
    }
    add_header Cross-Origin-Opener-Policy same-origin always;
    add_header Cross-Origin-Embedder-Policy credentialless always;
    add_header Cache-Control no-cache always;
    location = / {
        try_files /index.html =404;
    }
    location = /latency-check { return 302 /$is_args$args; }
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
        proxy_pass http://127.0.0.1:21878/health;
    }
    location = /api/secret-league {
        proxy_pass http://127.0.0.1:21878;
    }
    location = /v5/ws {
        proxy_pass http://127.0.0.1:21878/ws;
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
        root /var/www/blind-fight-static-681919c5;
        try_files $uri @first_speed_assets;
    }
    location @first_speed_assets {
        root /var/www/blind-fight-static-26c8b03d;
        try_files $uri @trial_assets;
    }
    location @trial_assets {
        root /var/www/blind-fight-static-2b9dd1bf;
        try_files $uri @d5_baseline;
    }
    location @d5_baseline {
        root /var/www/blind-fight-v5;
        try_files $uri @prior_rooms_client;
    }
    location @prior_rooms_client {
        root /var/www/rounds-d13;
        try_files $uri @earlier_assets;
    }
    location @earlier_assets {
        root /var/www/rounds-play;
        try_files $uri =404;
    }
    location / { try_files $uri =404; }
