# Save a team's notes to GitHub

A GitHub Action in your repository reads the notes once a day and commits what changed.
**It goes one way.** Changes made in GitHub do not come back to VimTex, and the next run overwrites them.

1. In VimTex, under Connections, make a token with *List rooms* and *Read notes*.
2. Make a repository, private unless everyone may read the notes.
3. Copy [`save.mjs`](save-to-github/save.mjs) to its root and [`save.yml`](save-to-github/save.yml) to
   `.github/workflows/save.yml`.
4. In the repository, open Settings, Secrets and variables, Actions. Add the secret `VIMTEX_TOKEN` with the
   token, and the variable `VIMTEX_TEAM` with the team's address, such as
   `https://your-vimtex.example/api/teams/t0123456789abcdef0123`.
5. Open Actions, Save notes, Run workflow.

Each note becomes `notes/<title>-<room id>.tex`. When nothing changed, there is no commit. When a note
can't be read, its file stays as it was and the run is marked as failed. A room that leaves the team
keeps its file. The token ends one day, at most a year from now; the run then fails and changes nothing.
