    # Public page URLs on blindfight.xyz. Keep the game and API routes separate.
    location = /docs.html { return 301 /docs$is_args$args; }
    location = /landing.html { return 301 /$is_args$args; }
    location = /docs/ { return 301 /docs$is_args$args; }
    location = /docs/start { return 301 /docs$is_args$args; }
    location = /docs { try_files /docs.html =404; }
    location ~ ^/docs/(?:start|contracts|receipts|scoring|clues|privacy|arenas|chests|collection|league|cards(?:/[a-z0-9_-]+)?|controls(?:/phone|/keyboard)?)/?$ {
        try_files /docs.html =404;
    }
    location ~ ^/(how-to-play|mind-games|privacy|history|league|season-1|season-2|chests|collection)/$ {
        return 301 /$1$is_args$args;
    }
    location ~ ^/(how-to-play|mind-games|privacy|history|league|season-1|season-2|chests|collection)$ {
        try_files /landing.html =404;
    }
