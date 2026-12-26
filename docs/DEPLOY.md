# Развёртывание на Oracle Cloud (Always Free) с HTTPS

Инструкция для Windows (PowerShell со встроенными `ssh` и `scp`). Результат: CineMate на машине
Oracle A1 с HTTPS на вашем домене; наружу открыты только порты 22, 80 и 443.

Исходные решения: сервер — Oracle Cloud, бесплатный тариф; домен куплен в Cloudflare Registrar,
DNS там же.

Бесплатный тариф ([Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)):
Ampere A1 (Arm), суммарно 2 OCPU и 12 ГБ памяти, 200 ГБ диска, 10 ТБ исходящего трафика в месяц.
Неиспользуемую машину Oracle может отозвать: если за 7 дней одновременно 95-й перцентиль CPU,
сеть и память ниже 20 %. Настройки PostgreSQL из `docker-compose.prod.yml` (`shared_buffers=3GB`)
заодно держат память выше порога. Все образы (`python:3.12-slim`, `node:22-alpine`,
`postgres:16`, `caddy:2`) есть для `linux/arm64`, поэтому готовые образы из CI (шаг 8) работают на сервере без эмуляции.

## 1. Oracle Cloud

1. Зарегистрируйтесь на <https://www.oracle.com/cloud/free/>. **Домашний регион выбирается один
   раз и потом не меняется.** Для пользователей из СНГ подходят Франкфурт, Амстердам, Стокгольм;
   во Франкфурте часто нет свободных A1.
2. Создайте SSH-ключ в PowerShell (если его ещё нет):
   ```powershell
   ssh-keygen -t ed25519 -f $HOME\.ssh\cinemate
   ```
   Публичный ключ — `$HOME\.ssh\cinemate.pub`.
3. Compute → Instances → Create instance:
   - образ: Ubuntu 24.04 для aarch64 (Canonical Ubuntu, ARM);
   - форма: `VM.Standard.A1.Flex`, 2 OCPU и 12 ГБ памяти;
   - загрузочный диск: 100 ГБ;
   - публичный IPv4 включён; SSH-ключ — содержимое `cinemate.pub`.
4. Ошибка «Out of capacity»: повторите позже или выберите другую зону доступности (Availability
   Domain) в том же регионе.
5. Запишите публичный IP машины (далее `IP`). Подключение:
   ```powershell
   ssh -i $HOME\.ssh\cinemate ubuntu@IP
   ```

## 2. Сеть

В образах Ubuntu от Oracle всё, кроме SSH, закрыто и в облачной сети, и на самой машине.
Нужно открыть порты в обоих местах.

1. **Security List сети VCN.** Networking → Virtual Cloud Networks → ваша сеть → подсеть →
   Security List → Add Ingress Rules: источник `0.0.0.0/0`, протокол TCP, порт назначения `80`;
   то же для `443`. Порт 22 уже открыт.
2. **iptables на машине** (по SSH):
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo apt-get install -y iptables-persistent   # на вопросы о сохранении правил ответьте Yes
   sudo netfilter-persistent save
   ```
   Позиция `6` стоит перед правилом `REJECT`; проверьте порядок: `sudo iptables -L INPUT -n --line-numbers`.
   Правила ACCEPT для 80 и 443 должны идти выше `REJECT`.

## 3. Проверка доступности из России до покупки домена

С июня 2025 года российские провайдеры режут соединения с сайтами за прокси Cloudflare: проходят
примерно первые 16 КБ
([блог Cloudflare](https://blog.cloudflare.com/russian-internet-users-are-unable-to-access-the-open-internet)).
По сообщениям, так же режут часть западных хостингов. Поэтому до покупки домена проверьте, что
ваш сервер доступен из российских сетей.

На сервере (временно, до установки Docker из шага 4 можно поставить его так же; если Docker уже
стоит — просто выполните):
```bash
head -c 1048576 /dev/urandom > test.bin
docker run -d --name tmpnginx -p 80:80 -v "$PWD/test.bin:/usr/share/nginx/html/test.bin:ro" nginx
```
С компьютера в российской **мобильной** сети (и желательно у нескольких провайдеров):
```powershell
curl.exe -o NUL -w "%{size_download} %{time_total}\n" http://IP/test.bin
```
Ожидается `1048576` и несколько секунд. Если загрузка обрывается около 16 КБ (`size_download`
порядка 16000), доступ режется: для пула `ru` нужен другой хостинг, решение за владельцем.
После проверки обязательно удалите тестовый контейнер: `docker rm -f tmpnginx; rm test.bin`.
Иначе он продолжит занимать порт 80, и Caddy не запустится. Docker ставится в шаге 4, поэтому
проверку удобнее делать после него, но до покупки домена.

## 4. Подготовка машины

```bash
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get install -y ca-certificates curl git
# Docker Engine и плагин compose из официального репозитория Docker
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker ubuntu     # затем выйдите и войдите по SSH заново
```

**Вход только по ключу.** Убедитесь, что вход по ключу работает (отдельным окном), затем:
```bash
sudo tee /etc/ssh/sshd_config.d/99-hardening.conf <<'CONF'
PasswordAuthentication no
PermitRootLogin no
CONF
sudo systemctl restart ssh
```

**Автоматические обновления безопасности:**
```bash
sudo apt-get install -y unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades
```

## 5. Cloudflare

1. Купите домен в Cloudflare Registrar.
2. DNS → Add record: тип `A`, имя `@`, IPv4 — `IP`; ещё одна запись `A` с именем `www` и тем же IP.
3. **Proxy status — «DNS only»** (серое облако) у обеих записей.

Прокси Cloudflare включать нельзя: через него российские провайдеры обрывают соединения (см. ссылку
в шаге 3). Сертификаты Let's Encrypt Caddy получает сам, для этого домен должен напрямую
указывать на сервер.

## 6. Первый запуск

```bash
git clone https://github.com/BobrovPavel/CineMate.git
cd CineMate
cp .env.example .env
nano .env
```
В `.env` заполните:
- `POSTGRES_PASSWORD` — надёжный пароль **без символов `@ / : #`** (он подставляется в URL базы);
- `TMDB_API_KEY`;
- `DOMAIN` — например, `example.com` (без `https://` и без `www`);
- `ACME_EMAIL` — почта для уведомлений Let's Encrypt;
- `UMAMI_DB_PASSWORD` и `UMAMI_APP_SECRET` — аналитика (раздел 13), необязательно: без них Umami выключен;
- по желанию `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` — тогда в командах ниже
  `-f ...` не нужны. Дальше в инструкции — полный вариант:

```bash
mkdir -p data backups && sudo chown 10001:10001 data backups   # тома app и scheduler
DC="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
$DC build
$DC --profile tools build app
$DC run --rm app migrate
$DC up -d
$DC ps
```
Образы в `docker-compose.prod.yml` берутся по тегу `${CINEMATE_TAG:-deployed}`. Тег `deployed` —
локальный, его ставит `deploy/deploy.sh` после первой автовыкладки; здесь `$DC build` собирает
образы именно под этим именем, поэтому команды выше работают. Если вместо сборки ставите готовые
образы из GHCR, до первой выкладки укажите тег явно (иначе Docker пойдёт за `:deployed` в GHCR
и вернёт «manifest unknown»): `CINEMATE_TAG=main $DC pull`, затем `CINEMATE_TAG=main $DC up -d`
(или нужный `sha-…`). Это только на первый запуск, в `.env` тег не записывайте. Дальше выкладывайте
через `deploy/deploy.sh` (он сам ставит тег `deployed`).

Вместе со стеком стартует `scheduler` (расписание и копии, раздел 10). Проверка: `https://ДОМЕН/api/health` в браузере или `curl https://ДОМЕН/api/health`.
Если сертификат не выдаётся — смотрите `$DC logs caddy` (чаще всего DNS ещё не обновился,
включён прокси Cloudflare или закрыт порт 80/443).

Постеры и фото актёров идут через сайт (`/tmdb/t/p/...`), а не напрямую с `image.tmdb.org`: из России он недоступен. Проверка: `curl -I https://ДОМЕН/tmdb/t/p/w92/ФАЙЛ.jpg` → `200` и `Cache-Control: public, max-age=31536000, immutable`; другой размер или имя файла → `404`.

### Вход через Яндекс ID и VK ID

Кнопки входа видят только пользователи пула ru, и только если заданы ключи. Оба способа
бесплатны. От пользователя сервер получает один идентификатор в сервисе: имя, почта и
телефон не запрашиваются и не хранятся.

Адреса возврата (одинаково для обоих сервисов, `mycinemate.com` — ваш домен, только `https`):
- Яндекс ID: `https://mycinemate.com/api/oauth/yandex/callback`
- VK ID: `https://mycinemate.com/api/oauth/vk/callback`

**Яндекс ID** (бесплатно, статус юрлица не нужен):
1. Откройте https://oauth.yandex.ru → «Создать приложение», платформа «Веб-сервисы».
2. В поле Callback URI впишите адрес возврата Яндекса из списка выше.
3. Права: только доступ к идентификатору пользователя (`login:info`); email, телефон и
   прочие права не отмечайте.
4. Скопируйте ID и пароль приложения.

**VK ID**:
1. Откройте кабинет VK ID (https://id.vk.com/about/business/go) и создайте приложение
   типа «Веб». VK ID может потребовать подтверждённый статус ИП или юрлица для
   публикации приложения — это зависит от правил VK на момент регистрации. Если требует,
   а статуса нет, пропустите VK ID: Яндекс ID работает без него, а кнопка VK просто не
   появится.
2. В «Доверенный Redirect URL» впишите адрес возврата VK ID из списка выше.
3. Права: только идентификатор пользователя; email, телефон и имя не запрашивайте.
4. Скопируйте ID приложения (секрет для обмена кода не нужен: используется PKCE).

**Куда вписать ключи на сервере.** В `.env` рядом с `docker-compose.yml`:
```
PUBLIC_BASE_URL=https://mycinemate.com
YANDEX_CLIENT_ID=...
YANDEX_CLIENT_SECRET=...
VK_CLIENT_ID=...
```
Затем `$DC up -d api` (перезапуск подхватит значения). `PUBLIC_BASE_URL` — без слэша в
конце и без пути. Проверка: войдите на сайт с русским языком интерфейса, откройте
«Профиль» — под карточкой «Сохраните профиль» появятся кнопки настроенных способов.
Секреты не коммитьте и не присылайте в чат.

### Вход через Google и Telegram

Кнопки видят только пользователи пула world (английский язык интерфейса), и только если
заданы ключи. Оба способа бесплатны. Сервер сохраняет один идентификатор (`sub` в Google,
числовой ID в Telegram): имя, почта и фото не запрашиваются и не хранятся.

**Google** (Google Cloud Console, бесплатно):
1. Откройте https://console.cloud.google.com → создайте проект (или выберите существующий).
2. «APIs & Services» → «OAuth consent screen»: тип External, название приложения и ваша
   почта поддержки. Области (scopes) добавлять не нужно: используется только `openid`.
   Нажмите «Publish app», чтобы войти могли все, а не только тестовые пользователи.
3. «Credentials» → «Create credentials» → «OAuth client ID», тип «Web application».
4. В «Authorized redirect URIs» впишите ровно
   `https://mycinemate.com/api/oauth/google/callback` (ваш домен, только `https`).
5. Скопируйте Client ID и Client secret.

**Telegram** (бесплатно):
1. В Telegram откройте @BotFather → `/newbot`, задайте имя и username бота (оканчивается на
   `bot`). Скопируйте токен бота.
2. `/setdomain` → выберите бота → впишите домен сайта: `mycinemate.com` (без `https://`).
   Без этого виджет входа не заработает.
3. Токен бота — секрет: он же проверяет подпись данных входа. Не присылайте его в чат.

**Куда вписать ключи на сервере.** В `.env` рядом с `docker-compose.yml`:
```
PUBLIC_BASE_URL=https://mycinemate.com
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
TELEGRAM_BOT_USERNAME=имя_бота
TELEGRAM_BOT_TOKEN=...
```
Затем `$DC up -d api`. `PUBLIC_BASE_URL` — без слэша в конце и без пути (общий с входом через
Яндекс ID и VK ID). Проверка: откройте сайт с английским языком интерфейса, «Profile» —
под карточкой «Save your profile» появятся кнопки Google и Telegram. Можно задать только
один из способов: второй просто не появится.

### Вход по ссылке на email

Способ видят только пользователи пула world (английский язык интерфейса), и только если
заданы все настройки ниже. Человек вводит адрес и получает письмо с одноразовой ссылкой на
15 минут. В базе хранится только HMAC адреса (ключ — `EMAIL_HMAC_KEY`, не короче 32 символов), сам адрес нужен лишь
в момент отправки. Не больше 3 писем в час на адрес и 10 на IP. Письма отправляются по SMTP
через любой бесплатный почтовый сервис.

1. **Выберите сервис.** Подойдёт любой с SMTP-доступом и бесплатным лимитом, которого хватает на
   ваш поток входов, например Brevo (около 300 писем в день), Mailjet, Resend или SMTP2GO.
   Зарегистрируйтесь и подтвердите свой адрес или домен отправителя.
2. **Получите SMTP-доступ** в кабинете сервиса: хост, порт (587 с STARTTLS или 465 с TLS),
   логин и пароль (часто это отдельный «SMTP-ключ», а не пароль от кабинета).
3. **SPF и DKIM в Cloudflare** (иначе письма уйдут в спам). В кабинете почтового сервиса
   откройте раздел с аутентификацией домена: он покажет готовые записи. В Cloudflare → DNS →
   Add record добавьте ровно их: TXT для SPF (если TXT с `v=spf1` уже есть, не создавайте
   второй, а допишите `include:` сервиса в существующий) и записи DKIM, обычно CNAME или
   TXT с именем вида `селектор._domainkey`. У всех этих записей **Proxy status — «DNS only»**.
   Дождитесь, пока кабинет сервиса покажет «Verified» (бывает до часа). По желанию добавьте
   TXT `_dmarc` со значением `v=DMARC1; p=none`.
4. **Сгенерируйте ключ** для хеширования адресов: `openssl rand -hex 32`. Запишите его в
   надёжном месте: если ключ потерять или заменить, уже сохранённые входы по email перестанут
   находить свои профили.
5. **Впишите настройки** в `.env` рядом с `docker-compose.yml`:
   ```
   PUBLIC_BASE_URL=https://mycinemate.com
   EMAIL_HMAC_KEY=...
   SMTP_HOST=smtp-relay.example.com
   SMTP_PORT=587
   SMTP_USER=...
   SMTP_PASSWORD=...
   SMTP_FROM=CineMate <noreply@mycinemate.com>
   ```
   Адрес в `SMTP_FROM` должен быть на подтверждённом в шаге 3 домене. Затем
   `$DC run --rm app migrate` (появилась таблица `email_login_tokens`) и `$DC up -d api`.
6. **Проверка:** откройте сайт с английским языком интерфейса, «Profile» — в карточке
   «Save your profile» появится поле для адреса. Отправьте ссылку себе, откройте письмо на
   другом устройстве: вы должны войти в тот же профиль. Если письмо не приходит, смотрите
   `$DC logs api` и раздел «Activity» в кабинете почтового сервиса. Секреты не коммитьте и
   не присылайте в чат.

## 7. Перенос данных с домашнего компьютера

**Дома** (PowerShell, в папке проекта, стек запущен):
```powershell
docker compose exec -T db pg_dump -U cinemate -Fc cinemate -f /tmp/cinemate.dump
docker compose cp db:/tmp/cinemate.dump .\cinemate.dump
scp -i $HOME\.ssh\cinemate .\cinemate.dump ubuntu@IP:~/
```
**На сервере** (в папке `CineMate`, стек из шага 6 запущен):
```bash
DC="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
$DC stop api frontend
$DC cp ~/cinemate.dump db:/tmp/cinemate.dump
$DC exec db pg_restore -U cinemate -d cinemate --clean --if-exists --no-owner /tmp/cinemate.dump
$DC run --rm app migrate
$DC up -d
$DC restart api    # API держит матрицу оценок в памяти
```
Затем `rm ~/cinemate.dump` (на обоих компьютерах: в дампе пользовательские данные).

**Альтернатива — с нуля:** после `migrate` выполните `import-movielens`, `import-ratings-csv`,
`sync-catalog` (см. README). Из дата-центра запросы к TMDB заметно быстрее.

## 8. Обновление версии

Образы собирает GitHub Actions (arm64) после влития в `main` и публикует в GHCR:
`ghcr.io/bobrovpavel/cinemate-app`, `cinemate-scheduler`, `cinemate-frontend` с тегами
`sha-<первые 12 символов коммита>` и `main` (последняя версия). Сервер ничего не собирает.

**Разовый шаг владельца.** Пакеты GHCR публичные (код открыт, секретов в образах нет), поэтому на
сервере не нужны ни логин, ни токены. После первой публикации откройте на GitHub профиль →
Packages → каждый из трёх пакетов → Package settings → Change visibility → Public. Если
пакет остался приватным, `pull` вернёт `denied`.

```bash
cd CineMate
git pull                         # compose-файлы, deploy/, docs
DC="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
CINEMATE_TAG=sha-0123456789ab $DC pull   # нужный тег
CINEMATE_TAG=sha-0123456789ab $DC --profile tools pull app
CINEMATE_TAG=sha-0123456789ab $DC run --rm app migrate
CINEMATE_TAG=sha-0123456789ab $DC up -d
```
Обычно это не нужно: сайт обновляется сам (workflow Deploy). Ручной путь — на первую установку
из GHCR (до первой выкладки тега `deployed` ещё нет, укажите `CINEMATE_TAG=main` или `sha-…`).
Откат и повторная выкладка — через `deploy/deploy.sh sha-… force`.

**Откуда берётся версия образа.** Выкладка (`deploy/deploy.sh`) после успешной проверки
здоровья помечает выложенные образы локальным тегом `deployed`; после отката на прошлую версию —
тоже. По умолчанию (`CINEMATE_TAG` не задан) любая ручная команда `$DC ...` использует именно
его, то есть ту версию, что выложена. Какая версия выложена: `cat .deploy-state/current`
(тег и коммит). Не записывайте `CINEMATE_TAG` в `.env` и не делайте `export`: тег закрепит ручные
команды на старой версии после следующей автовыкладки (`deploy.sh` предупредит об этом в логе).
Теги смотрите на странице пакета на GitHub (Packages → cinemate-app → Tags) или во вкладке
Actions (job `publish` у нужного коммита).

**Проверка после выкладки: индекс оценок.** Страница фильма считает оценки по `ratings.movie_id`;
без индекса `ix_ratings_movie_id` это полный перебор 6 млн строк. Убедитесь, что индекс есть и
используется (в плане должен быть `Index Scan` или `Bitmap Index Scan using ix_ratings_movie_id`,
без `Seq Scan on ratings`). Если индекс создавали вручную и команда прервалась, остаётся
нерабочий (`INVALID`) индекс: проверьте
`SELECT indisvalid FROM pg_index WHERE indexrelid = 'ix_ratings_movie_id'::regclass;` — должно быть
`t`, иначе `DROP INDEX ix_ratings_movie_id;` и снова `migrate`.

```bash
$DC exec db psql -U cinemate -d cinemate -c "EXPLAIN ANALYZE SELECT count(*) FROM ratings WHERE movie_id = 603;"
```

**Запасной путь — сборка на сервере** (если GHCR или Actions недоступны):

```bash
git pull
DC="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
$DC build
$DC --profile tools build app
$DC run --rm app migrate
$DC up -d
```

`$DC build` собирает образы под именем `...:deployed` и **заменяет** этот тег: после него ручные
команды и `up -d` работают с локальной сборкой, а `.deploy-state/current` по-прежнему показывает
прежнюю версию. Следующая автовыкладка вернёт `deployed` к выложенной версии.

## 9. Логи и состояние

```bash
$DC ps                  # у db и api должно быть healthy
$DC logs -f api         # также: frontend, caddy, db
$DC logs --tail 100 caddy
```
Логи ротируются (`json-file`, 3 файла по 10 МБ на сервис). Все сервисы стартуют сами после
перезагрузки машины (`restart: unless-stopped`).

## 10. Расписание и резервные копии

Сервис `scheduler` (образ приложения + `supercronic` + `postgresql-client` 16) запускается
вместе со стеком (`$DC up -d`) и выполняет задачи из `deploy/crontab`, время **UTC**:

| Когда                   | Что                                                             |
| ----------------------- | --------------------------------------------------------------- |
| ежедневно 01:00         | `cinemate sync-watch-providers --workers 8 --rps 30`            |
| ежедневно 02:00         | резервная копия БД (`deploy/backup.sh`)                         |
| ежедневно 03:00         | `cinemate sync-catalog --changes --workers 8 --rps 30`          |
| воскресенье 04:00       | `cinemate enrich-movies --workers 8 --rps 30`                   |
| пн–сб 04:00             | `cinemate enrich-movies --extended --workers 8 --rps 30`, затем `cinemate fill-russian-names --workers 8 --rps 30` |
| воскресенье 05:00       | `cinemate import-imdb-ratings`, затем `cinemate sync-kinopoisk-ratings` |
| пн–сб 06:00             | `cinemate sync-kinopoisk-ratings --resume-only`                 |
| воскресенье 09:00       | `cinemate kinopoisk-review find-missing --rps 30`               |

Если предыдущий запуск той же команды ещё идёт, новый пропускается (`flock`). Файл
`deploy/crontab` подключён к контейнеру как том: после правки достаточно `$DC restart scheduler`.

Перед первым запуском создайте каталоги для томов и отдайте их пользователю контейнера (uid
10001), иначе Docker создаст их от root и запись не получится:
```bash
mkdir -p data backups
sudo chown 10001:10001 data backups
$DC up -d scheduler
```

**Логи** (вывод всех задач попадает в логи контейнера):
```bash
$DC logs --tail 100 scheduler
$DC logs -f scheduler
$DC logs scheduler | grep "backup OK"     # итоговые строки копий
```

**Запустить задачу вручную** (в работающем сервисе, с той же защитой от наложения):
```bash
$DC exec scheduler flock -n /tmp/backup.lock bash /app/deploy/backup.sh
$DC exec scheduler flock -n /tmp/sync-catalog.lock cinemate sync-catalog --changes --workers 8 --rps 30
$DC exec scheduler flock -n /tmp/enrich-movies.lock cinemate enrich-movies --workers 8 --rps 30
$DC exec scheduler flock -n /tmp/enrich-movies.lock cinemate enrich-movies --extended --workers 8 --rps 30
$DC exec scheduler flock -n /tmp/import-imdb-ratings.lock cinemate import-imdb-ratings
$DC exec scheduler flock -n /tmp/kinopoisk-ratings.lock cinemate sync-kinopoisk-ratings --resume-only
```

**Состав, ключевые слова, возрастной рейтинг и франшиза.** `enrich-movies --extended` берёт
фильмы с оценками и все записи открытого набора (`PUBLIC_MOVIES_LIMIT` — фильмы, по умолчанию 40000, и `PUBLIC_SERIES_LIMIT` — сериалы, по умолчанию 20000), даже
без оценок: сначала те, у кого этих данных ещё нет, от популярных к менее популярным, затем
устаревшие (с оценками — через 30 дней, остальные — через 150). По расписанию команда идёт пн–сб
под тем же замком, что воскресный `enrich-movies`, поэтому они не пересекаются и не запрашивают
один фильм дважды. Первый прогон после выкладки — вручную, не дожидаясь ночи:
```bash
$DC exec scheduler flock -n /tmp/enrich-movies.lock cinemate enrich-movies --extended --workers 8 --rps 30
```
Один запрос на фильм: при 30 запросах в секунду 60 тысяч фильмов — примерно 40–60 минут (с
учётом записи в БД до часа). Прерванный прогон (Ctrl+C, ошибка TMDB) при повторном запуске идёт
дальше с места остановки. В конце команда печатает покрытие открытого набора:
`public set coverage: N movies, with credits: …, keywords: …, age rating: …, franchise: …`.

**Дата выхода (сортировка «Новее»).** Миграция `0030` добавляет `movies.release_date`
(TMDB `release_date` для фильма, `first_air_date` для сериала) и `release_date_checked_at`;
`year` не меняется. Дату пишут все команды, которые и так берут данные из TMDB, лишних запросов
нет. Для уже сохранённых фильмов последний проход `enrich-movies --extended` берёт фильмы
открытого набора без даты, от популярных к менее популярным; если даты нет в самом TMDB, фильм
помечается проверенным и повторно не запрашивается. Первое
заполнение — вручную после выкладки:
```bash
$DC exec scheduler flock -n /tmp/enrich-movies.lock cinemate enrich-movies --extended --workers 8 --rps 30
```
Один запрос на фильм: при 30 запросах в секунду 60 тысяч фильмов — примерно 40–60 минут.
Прерванный прогон при повторном запуске продолжает с места остановки. Порядок «Новее»: вышедшие
от новых к старым, фильмы с одним годом — после фильмов этого года с датой, невышедшие (дата или
год в будущем) — в самом конце.

**Описания на двух языках.** Миграция `0031` добавляет `movies.overview_ru`, `tagline_ru` и
`overview_checked_at`. `overview` и `tagline` теперь всегда английские, русский текст лежит в
`*_ru`; TMDB присылает оба в одном ответе, лишних запросов нет. Миграция сама переносит
сохранённые русские описания из `overview` в `overview_ru` пакетами по 5000 строк (русский —
если большинство букв кириллица), одной транзакцией: блокируются только переносимые строки, до
конца миграции; время на 637 тысячах строк не измерено, выкладывать вне пика. Откат возвращает
русский текст только туда, где `overview` пуст.
Английская страница показывает только английский текст (нет его — нет блока «Описание»),
русская — русский, а без него английский с `lang="en"`. В открытый набор входит фильм с описанием
хотя бы на одном языке, поэтому набор после миграции не меняется. Английские тексты для уже
сохранённых фильмов подгружает последний проход `enrich-movies --extended` (открытый набор,
от популярных к менее популярным; если английского описания нет в TMDB, фильм помечается
`overview_checked_at` и повторно не запрашивается). Первое заполнение — вручную после выкладки:
```bash
$DC exec scheduler flock -n /tmp/enrich-movies.lock cinemate enrich-movies --extended --workers 8 --rps 30
```
Один запрос на фильм: при 30 запросах в секунду 60 тысяч фильмов — примерно 40–60 минут.
Итоговая строка показывает, у скольких фильмов открытого набора есть английское и русское
описание (`English overview`, `Russian overview`).

**Русские имена и российский возрастной рейтинг.** После миграции `0028` у людей (`people`) и
франшиз (`collections`) есть `name_ru`, а у фильма — отдельные `certification_us` и
`certification_ru`; ранее сохранённый рейтинг миграция переносит в колонку своей страны. Имена
людей берутся из Wikidata (подпись `ru` по свойству P4985, TMDB person id; по 200 человек за
запрос, TMDB не нагружается), названия франшиз — из TMDB (`/collection/{id}?language=ru-RU`).
Сохраняются только имена кириллицей; нет перевода — не ошибка, поле остаётся пустым, а повторный
поиск этого имени идёт не раньше чем через `--retry-days` (90). Рейтинги обеих стран приходят в
том же ответе TMDB, что и состав (`enrich-movies --extended`), лишних запросов нет; у фильмов,
обновлённых до выкладки, российский появится при очередном обновлении (раз в 30 дней). Первое
заполнение — вручную, после `enrich-movies --extended`:
```bash
$DC exec scheduler flock -n /tmp/fill-russian-names.lock cinemate fill-russian-names --workers 8 --rps 30
```
Повторный запуск берёт только недостающее; `--only people|collections` и `--limit N` ограничивают
прогон. В конце команда печатает покрытие: `coverage: people N/M, collections N/M`. По
расписанию идёт пн–сб в той же строке, что `enrich-movies --extended`.

**Где посмотреть** (TMDB, данные JustWatch; `GET /api/public/movies/{id}/watch?country=US`).
Сервисы по странам приходят в том же ответе TMDB, что и остальные сведения о фильме
(`append_to_response=watch/providers`), отдельного запроса нет. Ночная задача
`sync-watch-providers` (ежедневно 01:00, замок `/tmp/sync-watch-providers.lock`) берёт открытый
набор (`PUBLIC_MOVIES_LIMIT`, `PUBLIC_SERIES_LIMIT`): фильм, проверенный меньше 7 дней назад
(`--stale-days`), пропускается, сначала идут популярные, прерванный прогон на следующую ночь
продолжается с непроверенных. Фильм, по которому у TMDB ничего нет (или он ответил 404), тоже
получает дату проверки и повторно запрашивается только через 7 дней. Первое заполнение — вручную
после `migrate`:
```bash
$DC exec scheduler flock -n /tmp/sync-watch-providers.lock cinemate sync-watch-providers --workers 8 --rps 30
```
60 тысяч фильмов — 60 тысяч запросов, около 35 минут при 30 запросах в секунду (на практике
дольше: ответ TMDB занимает около 0,9 с, нужно `--workers 8` и выше). Дальше за ночь обновляется
около 8,6 тысячи фильмов (одна седьмая набора), это примерно 5 минут. Команда печатает число
проверенных фильмов, фильмов с данными, ненайденных и сбойных; `--limit N` ограничивает прогон.
Данные хранятся одной записью на фильм (`movie_watch.providers`, JSON по странам), справочник
сервисов — `watch_providers`; на 60 тысяч фильмов это порядка 60–150 МБ вместе с индексом (см.
оценку в #457). Источник (JustWatch) нужно указывать рядом с данными — условие TMDB.

**Рейтинги Кинопоиска.** Еженедельный прогон идёт в воскресенье сразу после IMDb, в той же
строке `crontab`, а ежедневный запуск с `--resume-only` (пн–сб 06:00) доделывает прогон,
остановленный капчей, блокировкой или выкладкой. Обе строки под одним замком
`/tmp/kinopoisk-ratings.lock`, поэтому не накладываются. Полный прогон занимает около 2–3,5 часа
и примерно 150 МБ сжатого трафика; как идёт сбор — в README, раздел `sync-kinopoisk-ratings`.

- *Разобрать ненайденные фильмы и дубли.* После прогона на сервере (правила и формат решений —
  в README, раздел `kinopoisk-review`):
  ```bash
  $DC --profile tools run --rm app kinopoisk-review export --limit 500
  # скачать data/kinopoisk_review.csv, заполнить decision, положить обратно в data/
  $DC --profile tools run --rm app kinopoisk-review apply --file data/kinopoisk_review.csv
  ```

- *Добавить в каталог популярные фильмы, которых в нём нет.* Каталог грузился с порогом
  популярности TMDB, поэтому многие известные фильмы остались без пары. Команда ищет в TMDB
  нерешённые `unmatched` (от самых оцениваемых) и добавляет только надёжные совпадения. Первый
  запуск — вручную, после первого полного прогона `sync-kinopoisk-ratings`; сначала посмотреть
  сводку, потом запустить по-настоящему (`TMDB_API_KEY` берётся из `.env`):
  ```bash
  $DC --profile tools run --rm app kinopoisk-review find-missing --dry-run --limit 100 --rps 30
  $DC --profile tools run --rm app kinopoisk-review find-missing --rps 30
  ```
  Дальше команду запускает планировщик по воскресеньям в 09:00 UTC, через несколько часов после
  сбора рейтингов (под тем же замком `/tmp/kinopoisk-ratings.lock`). Один случай ищется не чаще
  раза в 30 дней, так что повторные запуски берут только новые случаи. Остальное остаётся в
  разборе (`kinopoisk-review export`, варианты TMDB — в колонке `tmdb_urls`).
- *Включить сбор.* По умолчанию он выключен. Один раз проверьте на сервере:
  ```bash
  echo 'KINOPOISK_SYNC=on' >> .env
  $DC --profile tools run --rm app sync-kinopoisk-ratings --dry-run --max-pages 3
  ```
  Команда печатает сводку; большая часть фильмов должна быть сопоставлена. Она идёт на
  выложенной версии образа (тег `deployed`, раздел 8), а не на старом `:main`. Затем пересоздайте
  планировщик, чтобы он увидел переменную: `$DC up -d scheduler` (образ при этом не меняется). Необязательно `KINOPOISK_DELAY`
  (секунды между запросами, не меньше 2, по умолчанию 4).
- *Состояние.* Таблица `kinopoisk_sync_runs`: `status` (`running`, `done`, `stopped`, `failed`),
  `last_page`, счётчики и `error`. Код выхода 3 (капча, SSO, блокировка, сеть) — прогон остановлен
  и продолжится на следующий день; 4 — изменилась вёрстка Кинопоиска, нужна правка разбора.
- *Выключить сбор* — убрать `KINOPOISK_SYNC` из `.env` (или поставить любое значение, кроме
  `on`) и пересоздать планировщик (`$DC up -d scheduler`). Рейтинги в базе остаются; второй
  источник — CSV владельца (`import-ratings-csv`, колонка `kp_rating`).

**Резервные копии.** `deploy/backup.sh` делает `pg_dump -Fc` в `./backups/cinemate-ГГГГММДД.dump`,
проверяет, что файл не пустой и читается `pg_restore --list` (иначе завершается с ошибкой и
старые копии не трогает), затем оставляет 7 последних ежедневных и 4 последних воскресных копии,
остальные удаляет. В конце в лог пишется строка `backup OK: ...`. Каталог `backups/` не
попадает в git. В копиях есть пользовательские данные: храните их с теми же мерами
предосторожности, что и саму БД.

**Восстановление БД из копии:**
1. Выберите копию: `ls -lh backups/`.
2. Остановите приложение и планировщик, чтобы никто не писал в БД:
   ```bash
   DC="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
   $DC stop api frontend scheduler
   ```
3. Скопируйте файл в контейнер БД и восстановите:
   ```bash
   $DC cp backups/cinemate-20261209.dump db:/tmp/restore.dump
   $DC exec db pg_restore -U cinemate -d cinemate --clean --if-exists --no-owner /tmp/restore.dump
   $DC exec db rm /tmp/restore.dump
   ```
4. Приведите схему к актуальной версии (копия могла быть сделана на более старой):
   `$DC run --rm app migrate`.
5. Запустите всё и проверьте: `$DC up -d`, затем `$DC ps` и `https://ДОМЕН/api/health`.

**Копии вне сервера (Cloudflare R2, шифрование age).** После успешной ночной копии
`deploy/backup.sh` шифрует дамп **открытым** ключом `age`, загружает файл
`cinemate-ГГГГММДД.dump.age` в бакет R2 и удаляет лишние: в облаке остаётся не больше 7
ежедневных, 4 воскресных и 3 месячных (самая новая за месяц) копии, то есть до 14 файлов. Один
файл ≈ размер дампа (около 200 МБ, age не сжимает), всего ≈ 2,8 ГБ из бесплатных 10 ГБ. Если
выгрузка не удалась, локальная копия остаётся, скрипт завершается с кодом ≠ 0, причина — в логе
(`offsite upload FAILED`). Если ни одна из переменных ниже не задана, выгрузка пропускается
(`offsite upload skipped`). Если задана часть, или нет `BACKUP_AGE_RECIPIENT`, это ошибка:
без шифрования ничего не уходит с сервера.

*Настройка R2:*
1. Cloudflare → R2 → Create bucket, например `cinemate-backups`.
2. R2 → Manage API tokens → Create API token, права **Object Read & Write**, только на этот
   бакет. Сохраните Access Key ID и Secret Access Key.
3. Адрес S3: `https://<ID аккаунта>.r2.cloudflarestorage.com` (ID виден в R2 → Overview).
4. Ключ шифрования создайте **на своём компьютере** (не на сервере) командой `age-keygen -o cinemate-backup.key`
   из age **1.3 или новее** (`age --version`; Windows: `winget install FiloSottile.age`). Ключ по умолчанию
   постквантовый: открытый ключ — очень длинная строка `age1pq1...` (около 2000 символов), закрытый
   начинается с `AGE-SECRET-KEY-PQ-1...`. Открытый ключ напечатан в выводе (`Public key: ...`), а позже
   его можно получить из файла: `age-keygen -y cinemate-backup.key`. Файл `cinemate-backup.key` — закрытый:
   храните его в менеджере паролей и ещё в одном месте вне сервера. Потеряете ключ, копии не
   открыть; попадёт ключ к другому, он прочитает все копии.
5. В `.env` на сервере:
   ```
   BACKUP_S3_ENDPOINT=https://<ID аккаунта>.r2.cloudflarestorage.com
   BACKUP_S3_BUCKET=cinemate-backups
   BACKUP_S3_ACCESS_KEY_ID=...
   BACKUP_S3_SECRET_ACCESS_KEY=...
   BACKUP_AGE_RECIPIENT=age1pq1...
   ```
   Открытый ключ вставляется в `BACKUP_AGE_RECIPIENT` **целиком, одной строкой**, без переносов и
   кавычек внутри. Старые ключи `age1...` (X25519) тоже работают: age 1.4 лишь предупреждает, что они
   устарели. Образ планировщика содержит age 1.4 (официальный релиз, проверка sha256 при сборке).
6. Пересоздайте планировщик (образ — выложенная версия, сборка не нужна), затем запустите копию вручную и проверьте:
   ```bash
   $DC up -d scheduler
   $DC exec scheduler flock -n /tmp/backup.lock bash /app/deploy/backup.sh
   $DC logs --tail 20 scheduler | grep -E "backup OK|offsite upload"
   ```
   В бакете должен появиться `cinemate-ГГГГММДД.dump.age`.

*Скачать, расшифровать и восстановить копию вручную* (на своём компьютере, нужны `age` **1.3+**
и клиент PostgreSQL; закрытый ключ `cinemate-backup.key` лежит у вас):
```bash
# 1. скачать файл из бакета (через панель Cloudflare или aws-cli)
export AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_DEFAULT_REGION=auto
aws s3 cp s3://cinemate-backups/cinemate-20261216.dump.age . \
    --endpoint-url https://<ID аккаунта>.r2.cloudflarestorage.com
# 2. расшифровать
age -d -i cinemate-backup.key -o cinemate-20261216.dump cinemate-20261216.dump.age
# 3. проверить, что дамп читается
pg_restore --list cinemate-20261216.dump > /dev/null && echo OK
# 4. восстановить в пустую базу (для боевой БД: остановите api/scheduler, как выше)
createdb -U postgres cinemate_restore
pg_restore -U postgres -d cinemate_restore --no-owner cinemate-20261216.dump
```
Для боевого сервера после шага 2 продолжайте с пункта 3 списка «Восстановление БД из копии»
(`$DC cp` файла в контейнер БД и `pg_restore --clean --if-exists`).

## 11. Автоматическая выкладка

После влития в `main` GitHub сам собирает образы (раздел 8), выкладывает их на сервер по SSH и
проверяет, что сайт жив. История выкладок — Actions → Deploy и страница Environments →
`production` в репозитории. Если выкладка не прошла, сервер откатывается на прошлую версию, а
workflow краснеет: GitHub присылает письмо.

Что делает `deploy/deploy.sh <тег>` на сервере: берёт блокировку (две выкладки не идут
одновременно: следующая ждёт до 1000 секунд, `DEPLOY_LOCK_WAIT`), проверяет команду (тег: `sha-` и 12
шестнадцатеричных символов или `main`, и необязательное второе слово ровно `force`; всё остальное —
отказ) и что коммит есть в `origin/main`; тег `main` сразу заменяется на `sha-<12 символов>`
последнего коммита `origin/main`, и дальше скрипт работает только с ним (скачивание, запуск, метка
`deployed`, откат, запись состояния). Если образа этого коммита ещё нет в GHCR, скрипт до любых
изменений останавливается с текстом «образ sha-… ещё не собран, дождитесь CI или укажите другой
тег». Если пометить образы как `deployed` не удалось, выкладка завершается с ошибкой и подсказкой
(команда `docker tag …`), а не с предупреждением.
Затем скрипт **выкладывает только вперёд** (см. ниже), ставит рабочую копию ровно на этот коммит (`.env`, `data/`, `backups/` не
трогаются), проверяет настройки compose (`config -q`), скачивает образы, при новых миграциях сначала делает резервную копию, затем
`migrate`, затем `up -d`, при изменении `deploy/Caddyfile` или `deploy/crontab` пересоздаёт
`caddy` (файл смонтирован отдельно, `reload` не увидел бы новый) или перезапускает `scheduler`. Потом ждёт до 3 минут: `api` в статусе healthy,
`https://ДОМЕН/api/health` и `https://ДОМЕН/` отвечают 200. Не дождался — откат на прошлый
успешный тег (он хранится в `.deploy-state/`). После успеха образы старше трёх последних
версий удаляются.

**Выкладка идёт только вперёд.** Если запрошенный коммит уже выложен или старше выложенного
(его предок), `deploy.sh` ничего не делает: не скачивает образы, не делает резервную копию, не
запускает `migrate` и не перезапускает контейнеры, а пишет «уже выложен sha-… (новее или тот же),
пропускаю» и выходит с кодом 0. Выложенное берётся из `.deploy-state/current`, а если файла нет —
из `HEAD` рабочей копии. Так порядок завершения CI у нескольких подряд влитых PR не важен: каждая
выкладка доходит до сервера (в workflow нет `concurrency`, а очередь держит блокировка на
сервере), старые отбрасываются, и на сайте в итоге самый новый коммит с зелёным CI.

**Как выглядит пропуск.** Запуск в Actions зелёный, в шаге Deploy есть аннотация
«Пропущено: уже выложен более новый sha-…», а в логе — строка «уже выложен … пропускаю». Письма
нет, на сервере ничего не изменилось.

> **Правило для миграций.** Миграции не откатываются автоматически, а откат кода идёт на
> прошлую версию при уже применённой миграции. Поэтому миграция должна быть совместима с
> предыдущей версией кода: в одном релизе только добавляйте (столбцы, таблицы, индексы), а
> удаление и переименование делайте отдельным релизом после того, как старый код ушёл.

#### Конфликт номеров миграций

Если две миграции получили один номер (или у цепочки две головы), `pytest` сразу останавливается
с одним сообщением: оно называет оба файла и следующий свободный номер. Проверка — это
`cinemate/db/migration_graph.py`, она читает файлы `migrations/versions/` без базы.

- **Кто чинит.** PR, в котором проверка покраснела после обновления от `main`, переименовывает
  свою миграцию. Это допустимо в рамках любой задачи.
- **Если обе миграции уже в `main`**, переименовывают ту, что не применена на сервере. Это видно в
  логе выкладки: какая версия выложена и была ли строка «new migrations: backing up before
  migrate».
- **Что поменять:** имя файла, `revision`, `down_revision`, строки «Revision ID / Revises» в
  докстринге, номера в тестах миграций.

### Настройка (один раз)

1. **Ключ выкладки** (PowerShell):
   ```powershell
   ssh-keygen -t ed25519 -N '""' -C cinemate-deploy -f $HOME\.ssh\cinemate-deploy
   Get-Content $HOME\.ssh\cinemate-deploy.pub
   ```
2. **Добавьте публичный ключ на сервер** с принудительной командой. Подключитесь по SSH
   (`ssh -i $HOME\.ssh\cinemate ubuntu@IP`) и добавьте **одну строку** в `~/.ssh/authorized_keys`
   (замените `ssh-ed25519 AAAA... cinemate-deploy` содержимым `.pub` и путь, если проект лежит не
   в `/home/ubuntu/CineMate`):
   ```
   command="/home/ubuntu/CineMate/deploy/deploy.sh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding ssh-ed25519 AAAA... cinemate-deploy
   ```
   Этот ключ умеет только запускать выкладку с тегом (и необязательным словом `force`): оболочки на сервере он не даёт, даже если
   секрет утечёт. Пользователь должен входить в группу `docker`, а `deploy.sh` быть
   исполняемым (`git pull` и `ls -l deploy/deploy.sh`).
3. **`known_hosts`** (PowerShell, `IP` — адрес сервера):
   ```powershell
   ssh-keyscan -t ed25519 IP
   ```
   Сверьте отпечаток с тем, что видите при обычном входе на сервер, и скопируйте строку целиком.
4. **Секреты** (GitHub → репозиторий → Settings → Secrets and variables → Actions → New
   repository secret):
   - `DEPLOY_HOST` — IP или имя сервера;
   - `DEPLOY_USER` — пользователь, например `ubuntu`;
   - `DEPLOY_SSH_KEY` — **закрытый** ключ, содержимое `$HOME\.ssh\cinemate-deploy` целиком, включая
     строки `BEGIN`/`END`;
   - `DEPLOY_KNOWN_HOSTS` — строка из шага 3.
5. **Окружение `production`**: Settings → Environments → New environment → `production`. В
   Deployment branches and tags выберите «Selected branches» и добавьте `main`. По желанию
   включите Required reviewers: тогда каждая выкладка будет ждать вашего подтверждения.
6. **Первая выкладка вручную**: Actions → Deploy → Run workflow → тег `main` → Run. Дальше
   каждый влитый в `main` PR выкладывается сам, когда CI зелёный. Сервер должен быть уже
   развёрнут по разделу 6, а `scheduler` запущен (резервная копия перед миграцией идёт в нём).

Изменения самого `deploy.sh` вступают в силу со следующей выкладки (скрипт обновляется вместе с рабочей копией).

### Частые ошибки

Если выкладка упала, откройте шаг Deploy в Actions: частые случаи подписаны в строке `Error`.

- **«Не заведены секреты выкладки: ...»** — в списке названы пустые секреты. Заведите их по шагу 4
  настройки (Settings → Secrets and variables → Actions). Секреты окружения и репозитория не
  смешиваются: проверьте, что они лежат там, где их видит окружение `production`.
- **`Host key verification failed`** — проверьте `DEPLOY_KNOWN_HOSTS`: в строке должны быть то же
  имя или IP, что в `DEPLOY_HOST`, и ключ `ed25519` сервера (`ssh-keyscan -t ed25519 IP`).
- **`Permission denied`** — публичный ключ не добавлен в `~/.ssh/authorized_keys` на сервере либо
  добавлен без принудительной команды `command="...deploy.sh",...`; проверьте также, что
  `DEPLOY_USER` — тот пользователь, у которого лежит эта строка, и что в `DEPLOY_SSH_KEY`
  закрытый ключ целиком, с строками `BEGIN`/`END`.
- **«compose config is invalid (missing variable in .env?): …»** — `docker compose` не принял
  настройки ещё до скачивания образов; сайт не тронут. После двоеточия — первая строка ошибки
  compose, обычно с именем переменной (`required variable … is missing a value`). Допишите её в
  `.env` на сервере (образец — `.env.example`) и перезапустите выкладку. Проверить вручную:
  `$DC --profile tools config -q`. «image pull failed» теперь значит только настоящую ошибку
  скачивания.
- **`denied` при скачивании образов** — пакеты в GHCR приватные. Сделайте их публичными
  (профиль/организация → Packages → пакет → Package settings → Change visibility) или выполните
  на сервере `docker login ghcr.io`.

### Откат и отключение

- **Откат**: Actions → Deploy → Run workflow → тег прошлой версии (`sha-` и 12 символов коммита;
  их видно в истории Deploy) и **галочка «Принудительно»**. Без галочки выкладка пропустится
  («уже выложен более новый…»). С ней выкладывается и тот же, и более старый коммит (так же
  делается повтор). Автоматическая выкладка `force` не передаёт никогда. Помните про правило для
  миграций выше.
- **Вручную на сервере**: `cd CineMate && deploy/deploy.sh sha-0123456789ab force` (без `force`
  старый коммит будет пропущен).
- **Временно выключить автовыкладку**: Actions → Deploy → меню `···` → Disable workflow
  (включение там же). Ручной запуск тоже не работает, пока workflow выключен.

### Каталог (`/api/public/catalog`): снимок открытого набора

Открытый набор, лайки по пулам и IMDb-оценки каталога API держит в памяти (`CatalogCache`), а не считает на каждый запрос. Новой таблицы и миграции нет, первого заполнения вручную не нужно.

- После перезапуска API собирает снимок сам в фоне (на PostgreSQL, ~2 с на 637 тыс. фильмов и 6 млн оценок). Запрос каталога, пришедший раньше конца сборки, ждёт её один раз; дальше ответ — десятки миллисекунд.
- Снимок обновляется не чаще раза в час (`CATALOG_TTL_SECONDS`): запрос на устаревшем снимке получает прежний результат и не ждёт, пересчёт идёт в фоне. Новые оценки и фильмы попадают в каталог с задержкой до часа.
- Память: порядка десятков мегабайт на 60000 записей открытого набора (40000 фильмов и 20000 сериалов).

## 12. Поисковики: robots.txt, карта сайта, подтверждение прав, IndexNow

Сайт сам отдаёт `/robots.txt` (личные страницы и `/api/` закрыты в обеих языковых версиях,
для Яндекса есть `Clean-param`), `/sitemap.xml` (индекс карт; части лежат в `/sitemaps/1.xml`,
`/sitemaps/2.xml`, … по 50 тысяч адресов, у каждого адреса обе версии с `hreflang`) и ключ
IndexNow. Личные страницы (лента, профиль, поиск, вход, онбординг) отдают метатег
`noindex, nofollow`; несуществующие адреса отвечают кодом 404.

Переменные в `.env` на сервере (пустая переменная — функции нет), после правки:
`$DC up -d frontend` (для `PUBLIC_MOVIES_LIMIT` и `PUBLIC_SERIES_LIMIT` — `$DC up -d api scheduler`):

| Переменная | Что делает |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | адрес сайта в карте и `robots.txt`; пусто — `https://mycinemate.com` |
| `GOOGLE_SITE_VERIFICATION` | метатег `google-site-verification` (значение `content`) |
| `YANDEX_VERIFICATION` | метатег `yandex-verification` (значение `content`) |
| `BING_VERIFICATION` | метатег `msvalidate.01` (значение `content`) |
| `PUBLIC_MOVIES_LIMIT` | сколько самых популярных фильмов открыто для поисковиков (страницы, карта сайта, каталог, «похожие», страницы людей, `enrich-movies --extended`); пусто — 40000, `0` закрывает фильмы. Фильмы и сериалы считаются порознь, поэтому сериалы не вытесняют фильмы. Применить: `$DC up -d api scheduler`. Карта сайта делится на части по 50 тысяч адресов сама |
| `PUBLIC_SERIES_LIMIT` | то же для сериалов; пусто — 20000, `0` закрывает сериалы. Вместе с `PUBLIC_MOVIES_LIMIT` по умолчанию это те же 60 тысяч записей |
| `INDEXNOW_KEY` | ключ IndexNow: 8–128 латинских букв, цифр и дефисов; файл ключа отдаётся по `/indexnow/<ключ>.txt` |

Ключ IndexNow придумайте сами, например `openssl rand -hex 16`.

**Как подтвердить права и отправить карту сайта** (один раз, после выкладки):

1. **Google Search Console** → Добавить ресурс → «Префикс в URL» → `https://mycinemate.com` →
   способ «Тег HTML»: скопируйте значение `content` в `GOOGLE_SITE_VERIFICATION`, выложите,
   нажмите «Подтвердить». Затем «Файлы Sitemap» → `sitemap.xml` → Отправить.
2. **Яндекс Вебмастер** → Добавить сайт → «Метатег»: значение `content` — в
   `YANDEX_VERIFICATION`. Затем «Индексирование» → «Файлы Sitemap» → добавить
   `https://mycinemate.com/sitemap.xml`. Проверьте «Инструменты» → «Анализ robots.txt» и
   «Проверка ответа сервера».
3. **Bing Webmaster Tools** → Add a site → «HTML Meta Tag»: значение `content` — в
   `BING_VERIFICATION`. Затем Sitemaps → Submit `https://mycinemate.com/sitemap.xml`.

**IndexNow** (Яндекс и Bing) — сообщить об изменённых адресах вручную:

```bash
$DC --profile tools run --rm app indexnow https://mycinemate.com/ https://mycinemate.com/ru
```

Ключ берётся из `INDEXNOW_KEY`, адреса должны быть на сайте из `NEXT_PUBLIC_SITE_URL`
(или `--site-url`). Ошибка `403` — ключ не совпадает с файлом `/indexnow/<ключ>.txt`: проверьте,
что фронтенд перезапущен после правки `.env`. Автоматические вызовы при изменении страниц
добавляют задачи самих страниц.

## 13. Аналитика: Umami без cookie

Статистика посещений — [Umami](https://umami.is) на нашем сервере: открытый код, без cookie, IP-адреса
не хранит (из него берётся только страна). Скрипт и приём событий идут через основной домен
(`/cm-a.js` и `/cm-e`, их отдаёт Caddy), поэтому всё работает из России и реже режется блокировщиками
рекламы. Панель — на `stats.<домен>`. Образ `ghcr.io/umami-software/umami:postgresql-latest`
собран и для `linux/arm64`; у Umami своя база (контейнер `umami-db`, том `umami_pgdata`).

**Umami необязателен.** Пока `UMAMI_DB_PASSWORD` и `UMAMI_APP_SECRET` не заданы (обе), Umami
выключен: контейнеры `umami` и `umami-db` не запускаются, Caddy не запрашивает сертификат для
`stats.<домен>`, на страницах нет скрипта. Выкладка и команды `$DC …` работают как обычно.
Когда обе заданы, `deploy/deploy.sh` сам включает профиль compose `analytics`. Вручную:
`$DC --profile analytics up -d` (или `COMPOSE_PROFILES=analytics` в `.env`). Блок
`stats.<домен>` лежит в `deploy/Caddyfile.stats` и подключается, только когда Umami включён. Если секреты заданы, а ручной `$DC up -d` идёт без `--profile analytics` (или `COMPOSE_PROFILES=analytics`), Caddy получит блок `stats.<домен>`, а Umami не запустится — всегда указывайте профиль.

**Первый запуск** (владелец):

1. DNS в Cloudflare: запись `A` с именем `stats` и тем же IP, что у `@`, **«DNS only»** (как в разделе 5).
2. В `.env` задайте `UMAMI_DB_PASSWORD` (без символов `@ / : #`) и `UMAMI_APP_SECRET`
   (`openssl rand -hex 32`). `UMAMI_WEBSITE_ID` пока оставьте пустым.
3. `$DC up -d` (Caddy сам получит сертификат для `stats.<домен>`; если `Caddyfile` менялся —
   `$DC restart caddy`). Откройте `https://stats.<домен>` и войдите: логин `admin`, пароль `umami`
   — **сразу смените пароль** (Profile → Password).
4. Settings → Websites → Add website: имя `CineMate`, домен — ваш `<домен>`. Откройте сайт →
   Edit → скопируйте **Website ID**.
5. Впишите его в `.env`: `UMAMI_WEBSITE_ID=<id>` и выполните `$DC up -d frontend`. Страницы пересобирать не нужно: ID читается при открытии страницы. Пока ID пуст,
   скрипта на страницах нет. Он также не грузится на `/dev/`.

**Проверка:** откройте `https://<домен>` и `https://<домен>/ru`, в панели в Realtime появятся оба
визита. Из России — через VPN или знакомых. В DevTools → Application → Cookies не должно быть
cookie аналитики (сессионная cookie `cinemate_session` — не аналитика, она нужна для оценок).

**Цели** (Events в панели, у каждой свойство `lang`: `en` или `ru`; визиты версий различаются и по
адресу — `/ru/...`):

| Событие | Когда |
|---|---|
| `onboarding_start` | колода онбординга загружена |
| `onboarding_finish` | выход из онбординга в ленту (в том числе по «Пропустить») |
| `first_reaction` | первая реакция в ленте за сессию вкладки |
| `search_movie_open` | открыт фильм из результатов поиска |

Чтобы смотреть цели по языку, в Events выберите событие и сгруппируйте по свойству `lang`
(или добавьте фильтр на свойство).

**Резервная копия.** Базу Umami `backup.sh` **не** копирует — осознанно: это только статистика,
потеря допустима, а основной базе она не мешает. Разовая выгрузка при желании:
```bash
$DC exec -T umami-db pg_dump -U umami -Fc umami > umami-$(date +%Y%m%d).dump
```

**Обновление Umami:** `$DC pull umami umami-db && $DC up -d umami` (схему БД образ мигрирует сам).
Страница `/privacy` (`/ru/privacy`) описывает, что собирается; при смене настроек поправьте
`frontend/src/lib/privacy.ts`.

## Не входит сюда

прокси и туннели Cloudflare, выгрузка копий во внешнее хранилище,
оповещения о сбоях и мониторинг — отдельные задачи.

### Вход по отпечатку или Face ID (passkey)

Работает для обоих пулов и не требует ключей сторонних сервисов: нужен только
`PUBLIC_BASE_URL` в `.env` (например `https://mycinemate.com`, без слэша в конце и без пути).
Его домен становится идентификатором сайта (relying party) для passkey, поэтому **сменить домен
позже нельзя без потери уже добавленных passkey**. Для проверки на своём компьютере задайте
`PUBLIC_BASE_URL=http://localhost:3000`. В базе хранятся только идентификатор ключа и открытый
ключ (таблица `passkey_credentials`); отпечаток и лицо остаются на устройстве. Проверка: откройте
«Профиль» в браузере с поддержкой passkey — под карточкой профиля появится кнопка «Добавить
вход по отпечатку или Face ID». Если браузер passkey не поддерживает, кнопка скрыта. Миграция
`0020` применяется вместе с остальными при запуске.
