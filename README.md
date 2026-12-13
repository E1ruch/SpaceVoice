# SpaceVoice

Go API и Flutter-клиент поддерживают регистрацию, вход, группы, одноразовые приглашения, каналы, чат через REST и WebSocket и голосовые комнаты LiveKit. [Техническая спецификация](docs/TECHNICAL_SPEC.md)

## Локальный запуск

Требуются Go 1.26 или новее и Docker с Compose.

```sh
docker compose up -d --wait postgres
export DATABASE_URL='postgres://spacevoice:spacevoice@127.0.0.1:5432/spacevoice?sslmode=disable'
export APP_ORIGIN='http://localhost:3000'
go run ./cmd/spacevoice migrate
go run ./cmd/spacevoice
```

Сервер слушает `127.0.0.1:8080`. Для браузера публикуйте Flutter Web и `/v1/` на одном origin. Для локальной проверки можно проксировать `/v1/` к API с хоста разработки, указанного в `APP_ORIGIN`.

| Переменная | Назначение |
|---|---|
| `HTTP_ADDR` | Адрес сервера |
| `APP_ORIGIN` | Разрешённый origin веб-клиента. Для альфы укажите HTTPS |
| `DATABASE_URL` | Подключение к PostgreSQL с правами на таблицы приложения |
| `TRUSTED_PROXY_IP` | IP единственного доверенного прокси. По умолчанию заголовки с адресом клиента игнорируются |
| `DB_MAX_CONNS` | Размер пула на экземпляр, по умолчанию 16. Для событий открывается дополнительное подключение |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Подключение медиасервера. Для локального API без LiveKit эти параметры можно пропустить |
| `WEB_DIR` | Каталог готовой Flutter Web сборки. Go отдаёт её с того же адреса, что и API |

```sh
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz
go test ./...
SPACEVOICE_TEST_DATABASE_URL="$DATABASE_URL" go test -race -v ./...
```

Интеграционный тест использует отдельную временную схему и требует разрешение на её создание в тестовой базе. Он поднимает два экземпляра API с общей PostgreSQL.

## Обновление API и прокси

Перед обновлением реплик запустите `go run ./cmd/spacevoice migrate` один раз. Миграция 4 добавляет приватные каналы. Существующие каналы остаются общедоступными внутри сервера. Новая версия требует Goose ≥ 4 и активный LISTEN для `/readyz`. После обновления всех реплик проверьте готовность каждой из них.

При работе за прокси ограничьте прямой доступ к API и задайте `TRUSTED_PROXY_IP` равным адресу прокси, который видит Go. Прокси должен перезаписывать входящий заголовок, например в Nginx через `proxy_set_header X-Real-IP $remote_addr;`. От доверенного прокси обязателен один корректный IP при регистрации и входе. У остальных запросов сервер берёт адрес TCP-соединения.

Все обновлённые реплики используют общую таблицу PostgreSQL. Вход и регистрация расходуют одну квоту в 30 попыток за минуту на IP и отдельную такую же квоту на нормализованный email. Лимит одновременных вычислений Argon2 действует на каждой реплике. При неопределённом результате отправки сообщения повторите запрос с тем же `client_message_id` и текстом. Остальные POST автоматически повторять нельзя.

## Flutter Web и десктоп

Требуется Flutter 3.50.3 или новее. Для локального запуска обоих клиентов с голосом выполните из корня проекта:

```sh
docker compose --profile voice up -d --wait
(cd client && flutter pub get && flutter build web)
export DATABASE_URL='postgres://spacevoice:spacevoice@127.0.0.1:5432/spacevoice?sslmode=disable'
export APP_ORIGIN='http://127.0.0.1:8080'
export WEB_DIR='client/build/web'
export LIVEKIT_URL='ws://127.0.0.1:7880'
export LIVEKIT_API_KEY='devkey'
export LIVEKIT_API_SECRET='spacevoice-local-livekit-key-for-testing'
go run ./cmd/spacevoice migrate
go run ./cmd/spacevoice
```

Веб-клиент доступен по адресу [http://127.0.0.1:8080](http://127.0.0.1:8080). Для голосовой проверки откройте вторую сессию в приватном окне или native-клиенте и войдите под другим аккаунтом.

В отдельном терминале из каталога `client`:

```sh
# macOS
flutter run -d macos
flutter test integration_test -d macos

# Windows, из среды Windows с настроенным Flutter
flutter run -d windows
flutter test integration_test -d windows
```

Настольный клиент по умолчанию использует `http://127.0.0.1:8080`. Для другого сервера укажите `--dart-define=SPACEVOICE_API_URL=https://ваш-сервер`. При входе Windows и macOS держат токен в памяти до закрытия приложения. Микрофон включается кнопкой после входа в комнату. Контейнер LiveKit и ключи в примере предназначены для разработки на loopback.
