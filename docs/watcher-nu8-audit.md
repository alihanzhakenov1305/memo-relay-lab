# Аудит watcher для NU8: zcash-devtool 8e760fe8

**Исходники:** [полный GitHub SHA `8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce`](https://github.com/zcash/zcash-devtool/tree/8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce). Проверены исходники именно этого коммита и файл из ранее переданного v1. Только чтение сети; живую транзакцию, заявку на кран и весь сценарий с реальным кошельком мы не запускали.

## 1. Точный CLI

Ниже `D` — бинарник, `A` и `B` — разные папки кошельков, `S` — один проверенный Testnet `host:port`. Создать папки заранее (`umask 077; mkdir -m 700 "$A" "$B"`): `init` создаёт файл identity, но не родительскую папку. При запросе mnemonic нажать Enter на пустой строке для нового тестового кошелька. Не помещать identity и seed в командную строку, чат или запись; передаётся только **путь** к файлу identity.

| Действие | Команда | Что точно установлено |
|---|---|---|
| Создать A | `"$D" wallet -w "$A" init -n test --name MRL-A -i "$A/identity.txt" -s "$S"` | `-n test` указать явно. Аналогично для B, с отдельным identity. [Аргументы](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/init.rs#L21-L53) · [приглашение и файл](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/init.rs#L93-L152). |
| Orchard-only адрес | `"$D" wallet -w "$B" generate-address --pool orchard` | Скопировать только строку `Address:`. Выбранный пул обязателен, два других исключены; сам префикс `utest1` этого не гарантирует. [Реализация](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/gen_addr.rs#L32-L112). |
| Предпочтительный перевод через URI | `"$D" wallet -w "$A" pay -i "$A/identity.txt" --payment-uri "$URI" -s "$S"` | CLI разбирает ZIP-321 и спрашивает подтверждение. Вводить `y` только после проверки B, суммы и комиссии. Флаг `--disable-confirmation` не использовать. [pay](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/pay.rs#L19-L85) · [подтверждение](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/send.rs#L245-L252). |
| Перевод с явным memo (альтернатива, не шаг после pay) | `"$D" wallet -w "$A" send -i "$A/identity.txt" --address "$B_UA" --value 100000 --memo "$MEMO" -s "$S"` | `--value` в zatoshi, `--memo` — обычный UTF-8 текст, не base64url. У этой команды **нет запроса подтверждения**, поэтому в runbook используется `pay`. [Флаги и источник](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/send.rs). |
| Сканирование B | `"$D" wallet -w "$B" sync -s "$S"` | Сканирует компактные блоки. Это не извлечение текста memo. [sync](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/sync.rs). |
| Получить memo | `"$D" wallet -w "$B" enhance -s "$S"` | Загружает полную транзакцию для запроса enhancement, расшифровывает и сохраняет в базе. [enhance](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/enhance.rs#L117-L136). |
| Прочитать B | `"$D" wallet -w "$B" list-tx --mode csv` | Читает локальную БД, без `-s`. Для просмотра вручную: `"$D" wallet -w "$B" list-tx`. [list_tx](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs). |

`get-info -s "$S"` показывает `server_uri`, `chain_name` и `chain_tip_height`, **но не branch ID**. Используйте `check-nu8.mjs` для проверки ветки. Пакет не утверждает, что рост серверной высоты доказывает подтверждение платежа или состояние сканирования B.

## 2. Байтовый контракт CSV

Точный заголовок из [Rust](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs#L112-L124):

```text
Date,Action,Symbol,Volume,Currency,Account,Total,Price,Fee,FeeCurrency,Memo
```

| № | Колонка | Фактическое значение |
|---|---|---|
| 1 | Date | Из локального `block_time`. Формат `YYYY-MM-DD HH:mm:ss +00:00:00` для UTC; если `block_time` нет, перед первым разделителем пусто. Это не факт обнаружения в mempool и не счётчик подтверждений. |
| 2 | Action | `RECEIVE` либо `SEND`. Строки для сдачи и внутренних переводов кошелька пропускаются. |
| 3 | Symbol | `TAZ` на Testnet. |
| 4 | Volume | Точное значение выхода, целая часть с минимальной шириной 3, ровно 8 десятичных знаков, пробел и тикер. Например, `  0.00100000 TAZ` с двумя ведущими пробелами. |
| 5 | Currency | Всегда `USD`, не значение курса. |
| 6 | Account | UUID с необязательным суффиксом ` (имя)`. Имя не экранируется; берите `MRL-B` без запятой и новой строки. |
| 7 | Total | Пусто. |
| 8 | Price | Пусто. |
| 9 | Fee | Пусто, если неизвестна, иначе тем же форматтером, что и Volume. |
| 10 | FeeCurrency | `TAZ` для Testnet, даже когда Fee пусто. |
| 11 | Memo | `Memo::Text` через `to_string()`, как есть, без добавления кавычек/экранирования. `None`, `Memo::Empty`, `Memo::Future`, `Memo::Arbitrary` печатаются одинаково: пустое поле. |

[Печать строки и пропуски выходов](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs#L274-L324) · [формат суммы](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/ui.rs#L8-L34) · [декодирование memo](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs#L213-L232) · [pinned librustzcash](https://github.com/zcash/librustzcash/blob/5cb957bc6fef32b598d94a0736d990c6788935c6/components/zcash_protocol/src/memo.rs#L213-L225).

- Это **не RFC 4180**. Считать ровно первые десять запятых разделителями; сохранять все оставшиеся запятые, кавычки и пробелы как часть memo. Многострочный текст не имеет безопасного разделителя: обычная лишняя строка отвергается, специально сформированная строка может имитировать выход. Только изолированный B и одноразовый однострочный тестовый код.
- **Бинарное не равно пустому.** Формат вообще не позволяет восстановить bytes для `Arbitrary` или `Future`. Некорректный UTF-8 в кодировке, которая объявляет себя текстом, может завалить программу: watcher не принимает частичный вывод при ненулевом коде.
- CSV не содержит txid, высоту блока или число подтверждений; отдельный `list-tx --json` возвращает txid/высоту без привязки к конкретной строке-выходу. Нельзя сшивать эти два вывода по позиции. Один tx может иметь несколько строк. Отметка `CONFIRMED` в watcher означает, что **кошелёк B дал строке mined date**; это не независимая проверка каноничности.

## 3. Сверка с v1 и исправление

В v1 совпали заголовок, порядок столбцов, десять запятых плюс хвост, конвертация в zatoshi через `BigInt`, `get-info / sync / enhance / list-tx --mode csv` и фильтр `RECEIVE`. Проблема v1: в режиме `--allow-amount-only` пустой хвост мог стать `memoText: ""` с `memoEncoding: "WALLET_TEXT"` и mined-строка выглядела как прочитанное подтверждённое memo. CSV так различить случаи не умеет.

**Исправление в v2.1** включено в [local-watcher.mjs](../scripts/local-watcher.mjs). Исходная сумма и код сохраняются в отдельном объекте `expected` для `promote-live`. Пустой хвост теперь не записывает поля memo, выставляет `CSV_MEMO_UNAVAILABLE` и статус `NEEDS_RECHECK` при наличии даты, либо `PENDING` без даты. Режим only-by-amount остаётся выключен по умолчанию; включать его только для единичного явно изолированного расследования. Memo-only и amount-only могут быть чужим выходом, а `matchCount` — число строк, не число транзакций. Отчёты без фактических данных никогда не маркировать `RECORDED_TESTNET`.

Прогон парсера и mock CLI: `node --test scripts/local-watcher.test.mjs` из корня проекта. Это регрессия синтетических строк и последовательности команд, не доказательство работы реального подписания, доставки или нод на Windows.
