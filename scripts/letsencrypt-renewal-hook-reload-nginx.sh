#!/bin/bash
# Deploy hook для certbot: выполняется после успешного продления сертификата.
# Установить на сервере: cp этот файл в /etc/letsencrypt/renewal-hooks/deploy/ и chmod +x.
# Тогда после каждого автообновления сертификата Nginx подхватит новые файлы.
set -e
systemctl reload nginx
