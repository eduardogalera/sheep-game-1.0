# Setup

Never put a password or token in this repository, an issue or a chat. The
repository is public. Keys go only in GitHub's secret settings.

## 1. Supabase
1. Create a free account at https://supabase.com.
2. Create two projects, `sheep` (real games) and `sheep-test` (rehearsals), in
   the region closest to the players. Save each database password in a password
   manager.
3. In both projects, open **Authentication > Sign In / Providers** and turn on
   **Allow anonymous sign-ins**. Players then join without an account.
4. Note each project's ID, under **Project Settings > General**. It isn't secret.
   - `sheep`: `qqtdjlvducduxfhybfsj`
   - `sheep-test`: `uvuftrhqtrngbolhgeon`
5. Under **Account > Access Tokens**, create a token for GitHub to publish with.
   It can manage the whole Supabase account, so treat it like a password.

## 2. GitHub secrets
In this repository, open **Settings > Secrets and variables > Actions > New
repository secret** and add:

| Name | Value |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | the access token |
| `SUPABASE_DB_PASSWORD` | database password of `sheep` |
| `SUPABASE_TEST_DB_PASSWORD` | database password of `sheep-test` |
| `DASHBOARD_PASSWORD` | a password of your choice for the dashboard, at least 12 characters |

A new or changed dashboard password starts working at the next publish.

## 3. Website
In **Settings > Pages**, set **Source** to **GitHub Actions**.

## 4. Check it
Open **Actions > Check setup > Run workflow**. It changes nothing, and lists each
item as OK or PROBLEM.
