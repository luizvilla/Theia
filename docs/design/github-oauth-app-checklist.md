# Checklist: OwnStudio's GitHub OAuth app (Q348)

For Luiz, before slice 3b's L3 acceptance. About 5 minutes. Only an owner of owntech-foundation can do it.

OwnStudio signs in to GitHub the way `gh` does, by the **device flow**: it shows a short code, the browser opens github.com/login/device, the person types the code and approves "OwnStudio". GitHub needs an OAuth app to name OwnStudio on that page. The device flow uses only the app's **Client ID**, which is public: no client secret is made or stored.

1. On GitHub, open **owntech-foundation → Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Fill in:
   - **Application name:** `OwnStudio`
   - **Homepage URL:** `https://www.owntech.org`
   - **Application description:** `OwnStudio signs in to share setups, follow colleagues and propose library changes.`
   - **Authorization callback URL:** `https://www.owntech.org` (the device flow does not use it, but GitHub asks for one)
3. Press **Register application**.
4. On the app's page, tick **Enable Device Flow**, then **Update application**.
5. Do **not** press "Generate a new client secret": OwnStudio does not need one.
6. Copy the **Client ID** (it starts with `Ov23` or `Iv1`) and send it. It goes into OwnStudio's settings in the repository; it is not a secret.
7. Optional: upload OwnTech's logo on the same page, so the approval page shows it.

What OwnStudio will ask for when a person approves it: the `repo` scope (push their setups, make forks and private repositories, invite collaborators, open pull requests). Nothing else.

Until the Client ID arrives, every test runs on the stand-in GitHub; nothing waits on this.
