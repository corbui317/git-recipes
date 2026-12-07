# The Cover photo sits outside a Recipe's history

A **Recipe** has one **Cover photo**, kept outside its **Versions** like **Category** and **Tags**: changing it saves no **Version**, it never appears in a **Comparison**, **Merge** or **Pull**, and a **Fork** copies it once. Photos are stored as shrunk files (about 1600 px wide) next to the database, so the whole server is still one data folder to back up.

## Considered Options

- **Photo as part of each Version**: a full visual history, but every **Merge** and **Pull** would need picture **Conflicts**, and each new photo would keep the old full-size ones forever.
- **Several photos per Recipe**: more than a household cookbook needs.
