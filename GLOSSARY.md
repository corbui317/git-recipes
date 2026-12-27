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
One line of a **Recipe**'s ingredient list: an item and its amount, a number and a unit where it has one ("2 tbsp"), or words that don't scale ("a pinch").

**Servings**:
How many portions a **Recipe** makes, as a number. A **Cook** can scale a **Recipe** to different **Servings**, which multiplies **Ingredient** amounts without saving a **Version**.
_Avoid_: Serve time, yield, serving size

**Notes**:
Optional free text on a **Recipe** for tips and substitutions.

**Step**:
One numbered instruction in a **Recipe**'s method.
_Avoid_: Direction, instruction

**Cook mode**:
A view of a **Recipe** for cooking it: all **Steps** listed with one current and in large text, **Steps** and **Ingredients** ticked off, and a screen that stays awake. What a **Cook** changes while cooking is saved only as a **Fork**, a **Branch** or a new **Version** of one; it never changes the **Main line**.
_Avoid_: Kitchen mode, cooking view

**Cook log**:
A **Recipe**'s list of the times a **Cook** made it, each with a date, a note and the **Version** cooked. Every **Cook** can see it; adding to it saves no **Version**.
_Avoid_: Cooked it, journal, history

**Shopping list**:
A **Cook**'s own list of things to buy, built from **Recipes** added at chosen **Servings** plus items typed in by hand. Lines with the same item and unit are added together.
_Avoid_: Grocery list, cart

**Favourite**:
A **Recipe** a **Cook** has starred. Private to that **Cook**.
_Avoid_: Bookmark, like, star

**Source**:
The web page a **Recipe** was imported from. An imported **Recipe** is owned by the **Cook** who imported it, like one they wrote, and its **Source** is never a **Fork**'s **Original**.
_Avoid_: Origin, upstream

**Share link**:
A web address that shows one **Recipe**, view-only, to anyone who has it, with no account. It follows the **Main line** and names no **Cook**. The **Owner** or an **Admin** turns it on and off; turning it on again makes a new address.
_Avoid_: Public link, guest access

## People

**Cook**:
A person with an account on a Git Recipes server. Every **Cook** can see every **Recipe** on it.
_Avoid_: User, member, chef

**Admin**:
A **Cook** who runs the server side of Git Recipes. The first **Cook** to sign up is one, and there can be several: an **Admin** can make a password **Cook** an **Admin** (or back), and with OIDC the provider's Admin group decides. The last **Admin** can never be demoted or removed. Invites and removes **Cooks** (password sign-up needs an invite), keeps the **Categories**, sets Settings for the whole server, and can manage, or delete, any **Recipe**.
_Avoid_: Superuser, root

**Settings**:
The page where a **Cook** manages their own account (theme, name, email, password, linked sign-in) and an **Admin** also manages the server (**Cooks** and their roles, invites, **Categories**, whether password sign-in shows).
_Avoid_: Preferences, profile, admin page

**Sign-in provider**:
The identity service (Authentik, Authelia or Pocket ID) a server can be pointed at so **Cooks** sign in with it instead of a password. It decides who may sign in and, through its groups, who is an **Admin**. One per server.
_Avoid_: SSO, login service

**Owner**:
The **Cook** who created a **Recipe** (or its **Fork**) and controls who may change it.
_Avoid_: Author, creator

**Contributor**:
A **Cook** the **Owner** has given permission to change a **Recipe**.
_Avoid_: Collaborator, editor

## Lines of history

**Fork**:
A new **Recipe** copied from another, owned by the **Cook** who forked it and staying connected to its **Original**. The way to make your own variation of someone else's **Recipe**.
_Avoid_: Copy, clone, remix

**Branch**:
A side line of **Versions** inside one **Recipe**, for testing a change before it becomes the real thing. Only the **Owner** or a **Contributor** can make one.
_Avoid_: Draft, experiment

**Original**:
The **Recipe** a **Fork** was copied from.
_Avoid_: Parent, upstream, source

**Main line**:
A **Recipe**'s own line of **Versions**: what a **Cook** sees as the recipe when no **Branch** is chosen.
_Avoid_: Main, master, trunk

**Merge**:
Bringing a finished **Branch** into the **Main line**, saved as one new **Version** with a **Change note**. A merged **Branch**'s **Versions** stay in history; a **Branch** that isn't merged is thrown away for good.

**Pull**:
Bringing new **Versions** of an **Original** into a **Fork**, saved as a new **Version** of the **Fork**. Only goes from **Original** to **Fork**, and the **Cook** picks which changes to take.
_Avoid_: Sync, update, rebase

**Conflict**:
An **Ingredient**, **Step** or field changed on both sides of a **Merge** or **Pull**. The **Cook** chooses which side wins.

**Restore**:
Saving an older **Version**'s contents as a new **Version** on top. History is never rewritten.
_Avoid_: Revert, rollback, undo

**Comparison**:
A side-by-side view of what changed between any two **Versions**: **Ingredients**, **Steps**, times, **Servings** and **Notes**.
_Avoid_: Diff

## Labels

**Category**:
The one group a **Recipe** belongs to, picked from a list the **Admin** keeps (Breakfast, Dinner, Dessert).
_Avoid_: Type, section, course

**Tag**:
A free-form label on a **Recipe**; it can have any number. Set by the **Owner**, a **Contributor** or the **Admin**.
_Avoid_: Keyword, label

**Cover photo**:
The one picture shown for a **Recipe**.
_Avoid_: Image, thumbnail, picture

**Category**, **Tags** and the **Cover photo** sit outside history: changing them saves no **Version**, and a **Fork** copies them once without **Pulling** later changes.

**Reset link**:
A one-time, one-hour link that lets a **Cook** set a new password; made by the server owner on the command line or by an **Admin** on Settings.

## Signing in

**Passkey**:
A phone or computer credential (WebAuthn) a **Cook** signs in with instead of typing a password. A **Cook** can have up to 20.
_Avoid_: Security key, biometric login

**Device code**:
A one-time code from **Settings** that lasts 10 minutes and lets a new device register one **Passkey**. It never signs anyone in by itself.
_Avoid_: Pairing code, magic link

**API token**:
A named `grt_` secret a **Cook** makes on **Settings** so a script or Claude can reach their data, with See or Change access to each of Recipes, Cook log, Shopping list and Favourites. Shown once; it never works as a session.
_Avoid_: API key, personal access token

