---
title: Share a card as a link
description: Send a card to anyone as a web page they can read, vote on and leave notes on, and end the link when you are done.
---

You can share a card as a link.
Whoever has the link sees the card on a web page, drawn as Infinitary draws it, on a computer or a phone.
They can vote on its options and buttons and leave notes on its words and pictures, live with everyone else who has the link.
There are no accounts and no permissions: the link is the access.

## Share a card

Open the card's **⋯** menu, in its top corner, and choose **Share…**.
Or open command search with ⌘K (Ctrl+K on Linux and Windows) and choose **Share card as a link**.
The Share panel opens.
Nothing leaves your computer until you press **Create link**.

The panel shows the page people will see, and what you can change before it leaves:

- **Words to hide**: select words in the page and press **Hide selected words**, or type them. They are hidden everywhere they appear.
- **Private details found**: file paths, your computers' names, email addresses and network addresses are hidden until you show them. Keys and tokens are never shown.
- **Pictures**: text inside a picture is not found, so leave out a picture that shows something private. Pictures lose their hidden metadata, such as where they were taken.
- **Your name on the page**: optional. Nobody checks it.
- **Link lasts**: how many days the link stays open.

Some things never leave: the card's thread, its earlier versions, the task, project and model, and your answer.
Attached files stay on your computer, and the page names them only.
A card that runs scripts of its own shows only a warning page on the web, and the panel says so before you create the link.

Cards that sign in, pay, open a secret or ask for your consent cannot be shared, and neither can cards Infinitary raises itself.

## After you share

Press **Copy link** and send the link however you like.

- **Update link** sends the card's present version, when it changed after you shared it. The page says it was updated.
- **End link** deletes the card, its votes and its notes from the web.
- **Show what I decide**: when you answer the card, voting closes and the page says only that you decided. Turn this on to show what you chose too. Once shown, it stays shown.

Settings → **General** lists every open link under **Card links**, below **Sharing**, where you can copy or end each one.
**Reset Infinitary** ends every open link first, and **Purge task data** ends the links of the cards it removes.

## Free links

Sharing is free for now, within limits: up to 10 open links, each lasting up to 30 days.
In your first week of sharing, the limit is 3 links of up to 7 days; the Share panel says when it grows.

## Sealed so we cannot read it

The card is sealed on your computer with a key that is part of the link, after the `#`.
Browsers never send that part, so the share service keeps only what it cannot open.
See [What leaves your computer](/what-leaves-your-computer/#a-card-you-share-as-a-link).

An organization can turn sharing off with `disableCardSharing`; see [Manage Infinitary in your organization](/manage-in-your-organization/).
