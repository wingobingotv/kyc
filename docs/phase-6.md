# Phase 6: Administration and automation

24 December 2026 · DEV-424

## Done

- **Rules.** The platform sends signals, for example a withdrawal. A rule compares their values, with groups of "and" and "or", and asks for a verification or puts the matter before a person. It has an order, a waiting time, versions and a history, and it can only watch. A trial with the last 30 days uses the same code as the live run.
- **No rule can reject anyone,** and nobody gets a second open case.
- **Desk.** Overview with numbers, filters, requests for a verification by hand, taking, assigning and escalating cases. After an escalation only a senior reviewer decides.
- **Reports.** One for each case that reaches a reviewer, in versions. Facts, results of software, open points and decisions of people are marked. Every finding leads to its evidence on the page. It suggests what to do next; the decision stays with a person.
- **Text of a language model** stands in its own box, marked as AI. Sentences without evidence, or about feelings, honesty or the decision, are dropped and counted.
- **Our own language model** (DEV-425) runs as two Docker services on the server and needs no manual step. It is measured there with `infra/measure-writer.sh`, never on a development machine.
- **AI assistants.** Name, voice, speed, face, languages, procedures and manner of speaking. What an assistant may do cannot be changed there.
- **Services.** Language model, voice and speech recognition with model, order and fallback; who checks documents; a connection test. Keys are never shown.
- **Calls and recording** on a page instead of the command line.
- **Costs** per case, day and month from prices that you enter. A missing price is shown as missing.
- **Staff** with roles, new access details and closing an account.
- **Audit log** with filters and a check that nothing was changed.
- All pages in Persian, Arabic, English and French.

## Decided by the owner

| Question | Decision |
|---|---|
| Budget reached | Only warn the administrators, never stop calls. This differs from the plan |
| Who writes reports | Preferably our own language model. Other companies get only coded findings, and only with a filed permission |
| Keys | On the server only. Everything else on pages, audited and without a rebuild |

## Known limits

1. **The language model has not been measured yet.** Its start, download and requests were tested with stand-ins only. That llama.cpp's image for graphics cards also runs without one follows from how it is built; its makers do not test it, so the first start on the server has to show it. Reports work without a model.
   - A graphics card is used by itself only if Docker passes cards on by default. Compose cannot ask for a card "if there is one".
   - The internal address has no password. Only the `worker` is in its network.
2. **Not tried:** no real key was used for the connection tests, and no container was built, because the development machine has no Docker.
3. An administrator can create a reviewer's account. That one person does not hold both roles is therefore only visible in the audit log, not prevented.
4. Costs are our own count, not the bill. Storage, the call server and our own check software have no price per use; enter them as fixed costs. If the officer dies during a call, its last use may be missing.
5. There is no highest cost for a single call. The minutes limit it.
6. ElevenLabs speaks only at a speed from 0.8 to 1.2.
7. The assistant's name is heard in the call but not shown on the user's page.
8. A verification requested by hand cannot name the assistant or carry a note. Add the note in the case.
9. The list of forbidden words can also drop a harmless sentence.
10. A report's link to a sentence of a call works after the recording has been opened, because opening it needs a reason.
11. New access details are shown as text, without a QR code.

## Security notes

- The keys of the services are in the officer and the worker, not in the API, which the internet reaches. The exception is ElevenLabs: the API uses its key only to know that it is there.
- Every change of a setting, price, rule, assistant and account is in the audit log, with the person.
- Nobody can change their own account, so one administrator always remains.
- A closed account or a new role ends all its sessions at once, and its cases go back to the others.
- Transcripts reach only a language model on our own server. When a recording is deleted, the sentences made from it are deleted too.
- The language model has no internet, no database and no files. The service that downloads it has the internet but sees no data. The file must have a fixed checksum.
- What people say in a call is given to the model as data. Its answer can only become sentences with evidence, never an action.
- The values of a signal are encrypted, and deleted after one year.

## Database

One migration, `20261226090000_administration`: eleven new tables for platforms and one for the state of services, new columns, and new permissions so that a platform's administrators can change their own settings for calls and recording. No case, file or decision is changed.

It moves the choice "which service first in calls" from `speech_settings.calls_first` to `provider_settings` and removes the old column. **The previous version of the service needs that column.** To go back without a restore, first run:

```bash
docker compose exec postgres psql -U kyc_owner -d kyc -c 'ALTER TABLE speech_settings ADD COLUMN calls_first text;'
```

This way back was not tried on a server.

The choice itself is then "as set on the server" and has to be made again. Make a backup before the update in any case.

## Before real users

Everything listed for Phases 2 to 5 · the prices from your contracts · two different people for administration and review · a measured language model, or none · reports and signals in the DPIA.
