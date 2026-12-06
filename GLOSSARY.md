# Git Recipes

A self-hosted cookbook where food recipes carry git-style history: people share recipes, make their own versions of them, and see exactly what changed and who changed it.

## Language

**Recipe**:
A dish's instructions for cooking it, kept with its full history of changes.
_Avoid_: Git recipe, how-to, snippet

**Version**:
A saved state of a **Recipe**, made on purpose and carrying a **Change note**. A **Recipe**'s history is its ordered **Versions**.
_Avoid_: Revision, commit, save, edit

**Change note**:
The short message attached to a **Version** saying what changed and why.
_Avoid_: Commit message, comment

**Ingredient**:
One line of a **Recipe**'s ingredient list: an item and its amount.

**Step**:
One numbered instruction in a **Recipe**'s method.
_Avoid_: Direction, instruction
