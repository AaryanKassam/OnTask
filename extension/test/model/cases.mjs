// Made-up pages with the answer a person would give. Used by run.mjs to score
// the on-device model, and to check a change to its instructions helps.

const p = (domain, title, text = '') => ({ domain, title, text });

// [task, page, right answer]. 'any' where a person could go either way.
export const JUDGE = [
  ['Linear algebra homework', p('khanacademy.org', 'Introduction to eigenvalues and eigenvectors (video)', 'Determinants, matrices and transformations. Transcript. Next lesson: finding the eigenvalues of a 3x3 matrix.'), 'on'],
  ['Linear algebra homework', p('youtube.com', 'Eigenvectors and eigenvalues | Chapter 14 - YouTube', '3Blue1Brown 6.2M subscribers. A visual understanding of eigenvectors, eigenvalues, and the usefulness of an eigenbasis.'), 'on'],
  ['Linear algebra homework', p('youtube.com', 'NBA top 10 plays of the night - YouTube', 'Official NBA highlights. Subscribe. Up next: LeBron best dunks.'), 'off'],
  ['Linear algebra homework', p('mathoverflow.net', 'Why is the determinant the volume of a parallelepiped?', 'I am looking for an intuitive explanation of why the determinant gives signed volume.'), 'on'],
  ['Chemistry lab report on titration', p('docs.google.com', 'Untitled document - Google Docs', 'Purpose: to find the concentration of an unknown HCl solution using a standard NaOH solution and phenolphthalein.'), 'on'],
  ['Chemistry lab report on titration', p('en.wikipedia.org', 'Phenolphthalein - Wikipedia', 'Phenolphthalein is a chemical compound often used as an indicator in acid–base reactions. It turns colourless in acidic solutions and pink in basic solutions.'), 'on'],
  ['Chemistry lab report on titration', p('amazon.ca', 'Amazon.ca: running shoes', 'Results for running shoes. Free delivery. Sponsored. Customer rating 4 stars and up.'), 'off'],
  ['Chemistry lab report on titration', p('reddit.com', 'r/nba - Game thread', 'Post game thread. Comments. Sorted by best.'), 'off'],
  ['Essay on the causes of World War I', p('britannica.com', 'Franz Ferdinand, Archduke of Austria-Este', 'His assassination in Sarajevo in 1914 was the immediate cause of the war between Austria-Hungary and Serbia.'), 'on'],
  ['Essay on the causes of World War I', p('jstor.org', 'The July Crisis and the Balance of Power on JSTOR', 'Abstract. This article reconsiders alliance commitments in 1914.'), 'on'],
  ['Essay on the causes of World War I', p('youtube.com', 'World Cup 2026: the best goals - YouTube', 'Official highlights. Every goal from the group stage.'), 'off'],
  ['Essay on the causes of World War I', p('youtube.com', 'How World War I started, explained - YouTube', 'Alliances, mobilisation and the July Crisis of 1914.'), 'on'],
  ['Essay on the causes of World War I', p('netflix.com', 'Netflix', 'Continue watching. Trending now. Top 10 TV shows today.'), 'off'],
  ['Essay on the causes of World War I', p('chess.com', 'Play chess online - Chess.com', 'New game. 10 min rapid. Play a friend. Puzzles.'), 'off'],
  ['Build a React login form', p('stackoverflow.com', 'useState not updating immediately after submit', 'I have an onSubmit handler that calls setEmail and then logs the old value.'), 'on'],
  ['Build a React login form', p('developer.mozilla.org', '<input type="password"> - HTML: HyperText Markup Language | MDN', 'Provides a way for the user to securely enter a password.'), 'on'],
  ['Build a React login form', p('github.com', 'Pull requests · acme/web-client', '12 open. Add password reset. Fix session cookie. Validate email on sign in.'), 'on'],
  ['Build a React login form', p('instagram.com', 'Instagram', 'Stories. Suggested for you. Liked by 4,302 others.'), 'off'],
  ['Apply for summer internships', p('linkedin.com', 'Software Engineer Intern, Summer 2027 | LinkedIn', 'Easy apply. 214 applicants. Qualifications: currently pursuing a degree in computer science.'), 'on'],
  ['Apply for summer internships', p('overleaf.com', 'resume_v4 - Online LaTeX Editor Overleaf', 'Education. Experience. Projects. Skills: Python, Java, SQL.'), 'on'],
  ['Apply for summer internships', p('espn.com', 'NFL Scores, 2026 Season', 'Final. Chiefs 27, Bills 24. Box score. Highlights.'), 'off'],
  ['Biology midterm review', p('quizlet.com', 'Cell respiration flashcards | Quizlet', 'Glycolysis: the breakdown of glucose to pyruvate. Krebs cycle. Electron transport chain.'), 'on'],
  ['Biology midterm review', p('khanacademy.org', 'The French Revolution (part 1)', 'Convocation of the Estates General. Storming of the Bastille.'), 'off'],
  ['Biology midterm review', p('mail.google.com', 'Inbox - Gmail', 'Primary. Promotions. Social. 1–50 of 2,304.'), 'any'],
  ['Plan a trip to Japan', p('jrailpass.com', 'Japan Rail Pass: prices and where it is valid', '7, 14 and 21 day passes. Shinkansen Tokyo to Kyoto.'), 'on'],
  ['Plan a trip to Japan', p('leetcode.com', 'Two Sum - LeetCode', 'Given an array of integers nums and an integer target, return indices of the two numbers.'), 'off'],
];

// [page, words a right guess contains, or null where there's no work to name]
export const GUESS = [
  [p('docs.google.com', 'Untitled document - Google Docs', 'The Causes of the French Revolution. Introduction. By 1789 the French crown was close to bankruptcy.'), ['french', 'revolution']],
  [p('learn.example.edu', 'Homepage - MATH 115', 'Assignment 6: row reduction and matrix inverses. Due Friday 11:59 pm.'), ['matrix', 'row', '115', 'assignment']],
  [p('youtube.com', 'Titration curves explained - YouTube', 'Strong acid with strong base. Equivalence point. Buffer region.'), ['titration']],
  [p('github.com', 'fix: retry on timeout by dana · Pull Request #48 · acme/api', 'Adds exponential retry when the upstream request times out. 3 files changed.'), ['retry', 'timeout']],
  [p('overleaf.com', 'cover_letter - Online LaTeX Editor Overleaf', 'Dear hiring manager, I am writing to apply for the data analyst position.'), ['cover', 'letter', 'analyst']],
  [p('kijiji.ca', 'Kitchener apartments and condos for rent', '2 bedroom near campus. $1,900. Parking included. Available January.'), ['apartment', 'rent', 'condo']],
  [p('en.wikipedia.org', 'Photosynthesis - Wikipedia', 'Photosynthesis is a system of biological processes by which organisms convert light energy into chemical energy.'), ['photosynthesis']],
  [p('mail.google.com', 'Inbox - Gmail', 'Primary. Promotions. Your order has shipped. CS 246 assignment 3 grades posted. Weekly digest.'), null],
  [p('youtube.com', 'YouTube', 'Home. Shorts. Subscriptions. Recommended. Lo-fi beats. Top 10 goals. Cooking pasta.'), null],
  [p('drive.google.com', 'My Drive - Google Drive', 'Name. Owner. Last modified. Photos. Taxes. Notes. resume.pdf'), null],
  [p('accounts.google.com', 'Sign in - Google Accounts', 'Email or phone. Forgot email? Next.'), null],
];

// Written after the instructions were settled, to check they weren't just
// fitted to the pages above. Don't tune against these.
export const UNSEEN_JUDGE = [
  ['Statistics problem set', p('statisticshowto.com', 'Central Limit Theorem: Definition and Examples', 'The sampling distribution of the mean approaches a normal distribution as the sample size gets larger.'), 'on'],
  ['Statistics problem set', p('desmos.com', 'Desmos | Scientific Calculator', 'sin cos tan. ans. log. Functions. History.'), 'on'],
  ['Statistics problem set', p('ticketmaster.ca', 'Concert Tickets 2026-2027 | Ticketmaster', 'Popular near you. Presale. Find tickets.'), 'off'],
  ['Statistics problem set', p('youtube.com', 'We tried every pizza in Toronto - YouTube', 'Food vlog. 1.2M views. Subscribe.'), 'off'],
  ['Write a history essay on the Cold War', p('youtube.com', 'The Cuban Missile Crisis explained in 20 minutes - YouTube', 'Kennedy, Khrushchev and thirteen days in October 1962.'), 'on'],
  ['Write a history essay on the Cold War', p('scribbr.com', 'How to cite a website in Chicago style', 'Footnotes and bibliography entries. Free citation generator.'), 'on'],
  ['Write a history essay on the Cold War', p('zara.com', 'New in: women | ZARA', 'Jackets. Knitwear. Add to basket.'), 'off'],
  ['Write a history essay on the Cold War', p('x.com', 'Home / X', 'For you. Following. Trending in Canada. Who to follow.'), 'off'],
  ['Fix the login bug in our Python API', p('docs.python.org', 'hashlib: Secure hashes and message digests', 'This module implements a common interface to many hash algorithms.'), 'on'],
  ['Fix the login bug in our Python API', p('stackoverflow.com', 'JWT token expired immediately after issue', 'exp claim is in UTC but the server clock is local time.'), 'on'],
  ['Fix the login bug in our Python API', p('allrecipes.com', 'Easy banana bread recipe', 'Prep time 15 minutes. Ingredients. Reviews.'), 'off'],
  ['Budget for next semester', p('td.com', 'Student line of credit | TD Canada Trust', 'Interest rates, repayment and how to apply.'), 'on'],
  ['Budget for next semester', p('docs.google.com', 'Untitled spreadsheet - Google Sheets', 'Rent 850. Groceries 320. Tuition 4200. Phone 45. Total.'), 'on'],
  ['Budget for next semester', p('twitch.tv', 'Twitch', 'Live channels we think you’ll like. Just chatting. Follow.'), 'off'],
];

export const UNSEEN_GUESS = [
  [p('notion.so', 'Week 9 - Operating systems', 'Paging and virtual memory. Page tables. TLB misses. Thrashing.'), ['operating', 'memory', 'paging']],
  [p('docs.google.com', 'PSYC 101 research proposal - Google Docs', 'Effects of sleep deprivation on working memory in undergraduates.'), ['psyc', 'sleep', 'proposal']],
  [p('leetcode.com', 'Longest Increasing Subsequence - LeetCode', 'Given an integer array nums, return the length of the longest strictly increasing subsequence.'), ['subsequence']],
  [p('coursera.org', 'Untitled', 'Supervised learning. Gradient descent for linear regression. Learning rate.'), ['gradient', 'regression', 'supervised']],
  [p('outlook.office.com', 'Mail - Outlook', 'Focused. Other. Meeting moved to 3. Your statement is ready. Lab 4 feedback.'), null],
  [p('reddit.com', 'Reddit - The heart of the internet', 'Popular. r/funny. r/news. r/askreddit. Create post.'), null],
  [p('netflix.com', 'Home - Netflix', 'Continue watching. My list. New releases.'), null],
];
