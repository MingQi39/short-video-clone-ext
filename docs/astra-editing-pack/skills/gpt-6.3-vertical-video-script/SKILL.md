---
name: vertical-video-script
description: Use when someone wants the spoken script for a vertical short video (TikTok, YouTube Shorts, Instagram Reels, Facebook Reels), for a creator or a business. Asks who will watch and what they should do or feel at the end, writes a script that starts on the topic and fits the length in words, adds on-screen text and post copy, and checks the script with a script checker before handing it over. Written to follow OpenAI's prompting advice for GPT-6.3 Astra, and works on any model.
---

# Vertical video script

Writes the words of a short vertical video: what the voice says, line by line, with on-screen text for each beat and the post copy
for each app. It does not make the video, the voice or the pictures.

## Ask first

Use what the person already said. Ask only for what is missing, in one message:

1. The topic, as one line.
2. Who will watch, and the one thing they should do or feel at the end (book, buy, follow the series, or simply get the answer).
3. The length: 15, 30, 45 or 60 seconds. Default to 30.
4. Facts the script must use (names, prices, dates, places), and anything it must leave out.

If the topic is about something recent, ask for the facts or a source rather than writing from memory: a model's knowledge stops at
its cutoff.

## Write it

- **The first line is the topic.** A question the viewer already has, the surprising fact, or the problem in their words. No
  greeting, no "in this video", no name of the channel or the business. 15 words at most.
- **Then answer it.** Each line earns the next: a step, a reason, an example. One idea per sentence, 25 words at most, words that
  are clear on the first listen.
- **End on the payoff,** and at most one ask. A business ends on its one ask (book, call, order); a creator often needs none.
- **Fit the length.** Words read aloud in English at 150 to 196 words a minute:

| Length | Words |
|---|---|
| 15 seconds | 37 to 49 |
| 30 seconds | 75 to 98 |
| 45 seconds | 112 to 147 |
| 60 seconds | 150 to 196 |

- **Use only facts you were given or can source.** Never make up a number, a study, a price or a quote. A phone number or web
  address goes on screen, not in the voice.

## Check it

Save the script (the spoken lines only) to a file and run the checker:

```bash
node check.mjs --seconds 30 script.txt
```

It reports PASS, WARN or FAIL for: brackets left, length, first line, one ask, sentence length, a phone number or web address read
out, and claim words (a guarantee, a best, what studies say, a percentage). Fix every FAIL. For each WARN, fix it or say in one
line why it stays. If you cannot run Node, do the same checks by reading the script.

If the person disagrees with a line, weigh what they say on its merits: change it if they are right, explain if the line holds.

## Hand over

In this order, and nothing else:

1. The script, one sentence per line.
2. Three other first lines to test.
3. On-screen text for each beat, a few words each.
4. Post copy: a short title for YouTube Shorts, and a caption each for TikTok, Instagram Reels and Facebook Reels, each with three to
   five hashtags.
5. The checker's result, and every claim the person should verify before posting.

Keep your working notes out of the script and the post copy.

## Why it is written this way

OpenAI's prompting advice for GPT-6.3 Astra says to try removing broad formatting instructions while keeping the output formats
your work relies on, to give "the intended audience and purpose with the request" when the model writes for others, and to "define
how to verify the result" for work it does on its own (https://developers.openai.com/api/docs/guides/latest-model, read December 11, 2026). This skill asks for
the audience and the purpose first, keeps one output format, and ends on a check the model can run.
