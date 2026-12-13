# Liquid Glass

13 декабря 2026 года импортированы 38 файлов в `src/components/liquid-glass/` командой

```sh
npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/liquid-glass.json
```

SHA-256 полученного JSON реестра — `9cb35d5f19efea8a6f3a65868b3959b37dc76ad5f90031caaada48201e7006b8`.
Лицензия MIT находится в [public/LICENSE-liquid-glass.txt](public/LICENSE-liquid-glass.txt).
Компоненты поля и меню импортируются напрямую, поскольку в этой ревизии общий index.ts их не экспортирует.
Адаптация для приложения находится в src/glass.tsx.
