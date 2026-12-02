// Lines added to Claude's prompt in more than one kind of chat.

/** Kuroko gives a blockquote its own copy button, so a draft can be copied on its own. */
export const DRAFT_RULE =
  "Always, when you write text for the user to send or paste somewhere (a message to a friend or colleague, an email, " +
  "a PR or ticket description, a reply, a post), put exactly that text in a Markdown blockquote (every line starting " +
  "with \"> \"), with nothing else inside it; your own comments go outside it. For example:\n" +
  "Here's a message you can send:\n\n> Hey! Portkey is an AI gateway…\n";

/** Kuroko draws images in replies, including files on the user's Mac. */
export const IMAGE_RULE =
  " Kuroko shows images in your replies: to show one (a chart or diagram you made, a screenshot, an image in the repo), " +
  "save it as a file if it isn't one and include it as Markdown, e.g. ![Sales by month](charts/sales.png), with an " +
  "absolute path, a ~/ path or one relative to your working folder. Web images (https://) show too.";
