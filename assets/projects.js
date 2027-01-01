/* Every project on the home page comes from this list.
   To add a project: copy one { ... } block, paste it at the end, and change the values.
   It appears in the full collection and menus; homeFeatured selects homepage picks.

   Fields
     title     Project name.
     type      Collection category: "Fantasy Leagues", "Simulations", "Games", "Social Tools".
     released  Year and month it went live, "YYYY-MM". For your records; it doesn't show on the card.
     line      One short line for its home page tile (about 35 characters).
     daily     true for a daily game; it also gets a row in Today's slate (assets/slate.js).
     tag       Optional short note next to the type, e.g. "Updated daily". Leave it out for none.
     fresh     [data file, start of its update commit's message]: the tag then says when that file last changed
               ("Updated 3 hours ago"), read from GitHub's commit list. Off for now (FRESH_LIVE in
               assets/project-cards.js): the tag shows as written.
     url       Where it lives on this site, relative to the home page (folder name + /).
     question  The question that started it. Shows in italics.
     summary   One or two sentences on what it is.
     facts     Three [number, label] pairs. The numbers hang on green scoreboard plates.
     stack     What it's built with.
     cover     image: screenshot in assets/covers/ (optional; without one, a colored
               block with the title is drawn instead). bg / band: the project's own colors.
     hub       true puts it in the homepage's Hubs section (first after the hero) and the Hubs group of its menu.
     homeFeatured true selects a project for the curated homepage. Full collections still show every visible project.
     featured  Optional featured badge on detailed cards.
     spotlight true puts it first on the page in a full-width card (use on one project).
     status    "live" (default) or "building" (listed with no Play button).
     hidden    true hides it until the homepage app code is entered. Direct links still work.
     members   true puts it in the home page's own section for people signed in to a Draft Lab account, and nowhere
               else (not the app code's list or the menus). Use it with hidden. Direct links still work.
     section   "kids" puts it on the "Made with my daughters" page (kids/) instead of the home page.
               "off" lists it nowhere (the Nick games); direct links still work.
     external  true for a project that lives on another site (url is then the full address).
     matchups  real games inside, shown on the card with both teams' logos: { you, opp, home or neutral, label },
               where you/opp are NFL abbreviations (Make the Call's famous calls, from its data.js).

   Collections and homepage picks follow this list's order, so order matters.
*/
window.PROJECTS = [
  {
    title: "Make the Call",
    homeFeatured: true,
    line: "NFL calls, graded on win probability",
    daily: true,
    tag: "New challenge every day",
    featured: true,
    spotlight: true,
    type: "Games",
    released: "2026-10",
    url: "win-probability/",
    action: "Make the call",
    question: "Go for it, punt, or kick? Would the math agree with you?",
    summary: "Coach through real NFL decisions, from Belichick's 4th-and-2 to last Sunday, and get graded on win probability, not on whether the play worked.",
    facts: [["1,500+", "real situations to call"], ["26", "famous calls, 2009 to Super Bowl LX"], ["25", "seconds on the play clock"]],
    matchups: [
      { you: "NE", opp: "IND", home: false, label: "4th-and-2, 2009" },
      { you: "SEA", opp: "NE", neutral: true, label: "Super Bowl XLIX" },
      { you: "PHI", opp: "NE", neutral: true, label: "The Philly Special" },
      { you: "DET", opp: "SF", home: false, label: "NFC Title Game, 2023" }
    ],
    stack: ["JavaScript", "Python", "R", "Supabase"],
    cover: { image: "assets/covers/win-probability.webp?v=20261112", bg: "#0E2A1F", band: "#F7D23E" }
  },
  {
    title: "Mock your league",
    line: "Your league's next draft, against bots that draft like each manager",
    tag: "Yoenis in March, Rohan in August",
    type: "Games",
    released: "2026-12",
    url: "fantasy/league-mock/",
    action: "Mock your league",
    question: "What if every bot drafted like the guy whose team it runs?",
    summary: "Mock the 2027 Don't Forget to Wipe Yoenis snake draft or the Lige de Rohan auction in Draft Lab's draft room. Each bot drafts like its manager: in Yoenis, how many pitchers he takes early, when he grabs a closer and a catcher, the MLB team he can't quit; in Rohan, how he splits his money by position. Every team keeps its best under its league's rule, and you pick yours.",
    facts: [["14", "years of Yoenis drafts behind the bots"], ["2", "Rohan auctions behind the bidders"], ["2", "leagues, each with its own keeper rule"]],
    stack: ["JavaScript", "Node"],
    cover: { image: "assets/covers/league-mock.webp", bg: "#1F4532", band: "#BD3039" }
  },
  {
    title: "Start or Sit",
    line: "Five calls from tonight's NBA, NHL or college games",
    daily: true,
    tag: "New five every day",
    type: "Games",
    released: "2026-12",
    url: "fantasy/start-or-sit/",
    action: "Make tonight's calls",
    question: "Jokic or Wembanyama tonight. Who scores more fantasy points?",
    summary: "Five head-to-head calls from tonight's NBA, NHL or college basketball games, each between two players who average within a few points of each other. Start the one who scores more DraftKings points. Each call locks at its first tip and settles from the box scores, with a board for the group chat the morning after.",
    facts: [["5", "calls a night, the same for everyone"], ["6%", "or closer between each pair's averages"], ["0", "calls that count if a player sits"]],
    stack: ["JavaScript", "Supabase", "GitHub Actions"],
    cover: { image: "assets/covers/start-or-sit.webp", bg: "#13233A", band: "#F6C445" }
  },
  {
    title: "Rewind",
    line: "Draft a week that already happened",
    daily: true,
    tag: "New week every day",
    type: "Games",
    released: "2026-12",
    url: "fantasy/rewind/",
    action: "Replay today's week",
    question: "Week 6, $50,000, eight players. Knowing only what they'd done before that Sunday, who do you start?",
    summary: "A fantasy lineup from a real NFL or NBA week that's already been played. Every price comes from what the player had averaged going in. Lock it and his real points come in, against the best lineup the cap could have bought and a field of 400 bot lineups. Same weeks for everyone, with a board for the group chat.",
    facts: [["8", "players under a $50,000 cap"], ["400", "bot lineups you're ranked against"], ["2", "leagues: NFL and NBA"]],
    stack: ["JavaScript", "Python", "Supabase"],
    cover: { image: "assets/covers/rewind.webp", bg: "#13233A", band: "#F6C445" }
  },
  {
    title: "Guess the Pick",
    line: "Name the draft pick from the slot",
    daily: true,
    tag: "New ten every day",
    type: "Games",
    released: "2026-10",
    url: "guess-the-pick/",
    action: "Name the pick",
    question: "2014, pick 41, Denver. Who'd they take?",
    summary: "Draft trivia from the last 20 NBA and NFL drafts. You get the year, the pick and the team that made it, and you name the player. A daily ten for the group chat, or endless until you whiff three times.",
    facts: [["1,400+", "picks, 2007 to 2026"], ["10", "picks in the daily, same for everyone"], ["5", "points a pick, minus hints"]],
    stack: ["JavaScript", "Python"],
    cover: { image: "assets/covers/guess-the-pick.webp", bg: "#0B1626", band: "#C8102E" }
  },
  {
    title: "The Number",
    homeFeatured: true,
    line: "NFL pick'em against the spread",
    tag: "Weekly",
    type: "Games",
    released: "2026-11",
    url: "pickem/",
    action: "Make your picks",
    question: "Chiefs -3 at Atlanta. Do you lay the points?",
    summary: "Every NFL game on one card, against a line that freezes the day before the week starts. Pick them all, change your mind until kickoff, and climb the season standings. Start a private group and see your friends' picks the moment each game kicks off.",
    facts: [["1", "line per game, the same for everyone"], ["½", "a point for a push"], ["200", "players a group can hold"]],
    stack: ["JavaScript", "PostgreSQL"],
    cover: { image: "assets/covers/pickem.webp", bg: "#E4ECDF", band: "#C21E2E" }
  },
  {
    title: "Journeyman",
    homeFeatured: true,
    line: "Name the player from his teams",
    daily: true,
    tag: "New ten every day",
    type: "Games",
    released: "2026-10",
    url: "journeyman/",
    action: "Name the journeyman",
    question: "Chicago, New York, Golden State, Atlanta, Portland, LA. Who is he?",
    summary: "Every team he played for, drawn as one line on a transit map. Name the player, and buy clues if the stops aren't enough. NBA, NFL and MLB journeymen, a daily ten for the group chat or endless until you whiff three times.",
    facts: [["1,200", "players with 4+ franchises"], ["3", "leagues: NBA, NFL and MLB"], ["14", "teams for Edwin Jackson, the MLB record"]],
    stack: ["JavaScript", "Python"],
    cover: { image: "assets/covers/journeyman.webp", bg: "#F1F2EE", band: "#FCCC0A" }
  },
  {
    title: "Scouting Report",
    line: "Draft takes that aged badly",
    daily: true,
    tag: "New five every day",
    type: "Games",
    released: "2026-10",
    url: "scouting-report/",
    action: "Open the file",
    question: "The draft experts were sure about him. Who were they talking about, and how did it go?",
    summary: "Real pre-draft quotes from Kiper, McShay, Mayock, Zierlein, DraftExpress and more, every one of them aged badly. Name the prospect, then see how his career actually went: busts sold as franchise saviors, future stars written off. NFL and NBA, five a day.",
    facts: [["92", "real quotes, each linked to its source"], ["0", "quotes that aged well"], ["5", "points a file, minus the bars you lift"]],
    stack: ["JavaScript", "Python", "Supabase"],
    cover: { image: "assets/covers/scouting-report.webp", bg: "#2A2420", band: "#E2B84A" }
  },
  {
    title: "Night Out",
    line: "Boston plans for the group",
    tag: "Updated daily",
    hidden: true,
    type: "Social Tools",
    released: "2026-10",
    url: "calendar/",
    question: "What's worth leaving the couch for, and who's in?",
    summary: "A shared calendar for Boston events, restaurants, and trips, with group planning and ticket tracking.",
    facts: [["Daily", "refresh of shows and games"], ["62", "restaurants, rated 1 to 5 stars"], ["4½ hr", "longest road trip it looks for"]],
    stack: ["JavaScript", "Python", "Cloudflare Workers", "GitHub Actions"],
    cover: { image: "assets/covers/calendar.webp", bg: "#17130E", band: "#FFC53D" }
  },
  {
    title: "Draft Lab",
    line: "Mock drafts, rankings and leagues for every sport",
    type: "Fantasy Leagues",
    featured: true,
    released: "2026-11",
    url: "fantasy/",
    action: "Pick a sport",
    question: "What if every league I play in ran on the same draft room and the same season engine?",
    summary: "Fantasy basketball, football, baseball, hockey and college hoops on one draft room and season engine: mock drafts against bots, rankings for your scoring, demo leagues, and real leagues with friends.",
    facts: [["6", "sports on one kit"], ["10", "draft formats, from snake to sealed lists"], ["8", "demo leagues that play in real time"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/fantasy.svg", bg: "#13233A", band: "#F6C445" }
  },
  {
    title: "Bastille Day: 2026 recap",
    line: "Jeff won the guillotine league",
    tag: "Season over",
    type: "Fantasy Leagues",
    released: "2026-10",
    url: "guillotine/",
    question: "In a league that cuts its lowest score every week, who's next, and who's left in December?",
    summary: "A Yahoo-powered fantasy football dashboard that models survival odds across thousands of seasons.",
    facts: [["20,000", "simulated seasons per update"], ["15", "teams, one cut every week"], ["Daily", "refresh from Yahoo"]],
    stack: ["JavaScript", "Python", "Monte Carlo simulation", "GitHub Actions"],
    cover: { image: "assets/covers/guillotine-recap.svg", bg: "#0E1A30", band: "#C8102E" }
  },
  {
    title: "Lige de Rohan",
    line: "The football league's home base",
    tag: "Live on game days",
    hidden: true,
    type: "Fantasy Leagues",
    released: "2026-10",
    url: "rohan/",
    action: "Enter the league",
    question: "Twenty-one seasons in, who's actually running this league?",
    summary: "The league house for a 10-team ESPN keeper league: live matchups and projections, league history, rules, and drafts.",
    facts: [["21", "seasons since 2006"], ["$205", "auction budget per team"], ["3", "keepers per team"]],
    stack: ["JavaScript", "ESPN and Sleeper data"],
    cover: { image: "assets/covers/rohan.webp", bg: "#122B24", band: "#D4C08A" }
  },
  {
    title: "Don't Forget to Wipe Yoenis",
    line: "The keeper league record book",
    type: "Fantasy Leagues",
    released: "2026-10",
    url: "yoenis/",
    action: "Open the record book",
    question: "Fourteen drafts in, who's worth keeping next March?",
    summary: "A searchable history of a long-running fantasy baseball league, with keeper analysis and draft tools.",
    facts: [["5,600", "draft picks since 2013"], ["14", "seasons of champions and standings"], ["3", "keeper years, then back in the draft"]],
    stack: ["JavaScript", "Python"],
    cover: { image: "assets/covers/yoenis.svg", bg: "#1F4532", band: "#BD3039" }
  },
  {
    title: "Sunday Strategist",
    line: "Read the defense, call the play",
    type: "Games",
    released: "2026-10",
    url: "sunday-strategist/",
    action: "Read the defense",
    question: "The nickel's walked down and showing blitz. Is he coming, and where does the ball go if he is?",
    summary: "A football coaching game: diagnose the defense, set the protection, call the play, then see who had to hold up and why it worked. Call it from either side of the ball on real NFL snaps. Graded on the decision, not the result.",
    facts: [["480", "real NFL snaps from 2023 to 2025"], ["9", "lessons, from fire zones to 2-Man"], ["2", "sides of the ball to call"]],
    stack: ["JavaScript", "SVG"],
    cover: { image: "assets/covers/sunday-strategist.svg", bg: "#0D1821", band: "#F7D23E" }
  },
  {
    title: "NBA Hub",
    hub: true,
    line: "Standings, lottery odds, rotations five years out, trade value",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-11",
    url: "nba/",
    fresh: ["nba/data/ratings.json", "Update NBA ratings"],
    action: "Open the hub",
    question: "Who's actually worth his contract, and what does every roster look like in 2030?",
    summary: "This season played out 1,000 times from every team's real record, with the play-in, the playoffs and the 3-2-1 lottery. Every rotation and cap sheet rolled forward five seasons as contracts end and draft picks arrive, surplus value for every contract and pick (picks priced by what each slot has produced since 2001), a trade builder that checks the apron rules, and next summer's free agents.",
    facts: [["30", "rotations and cap sheets"], ["5", "seasons on the year slider"], ["1,080", "draft picks behind the pick values"]],
    stack: ["JavaScript", "Python"],
    cover: { image: "assets/covers/nba-hub.svg", bg: "#F5F4F0", band: "#C60C30" }
  },
  {
    title: "NFL Hub",
    hub: true,
    line: "Playoff odds, player ratings, trade values and an offseason you can play out",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-11",
    url: "nfl/",
    fresh: ["nfl/data/league.json", "Update NFL Hub data"],
    action: "Open the hub",
    question: "What would it take to trade for a star, and what should every team do with its cap this offseason?",
    summary: "The rest of the season played out thousands of times from the betting market's spreads, with every division's projected records and playoff odds. A player rating built from play-by-play plus-minus and three seasons of production, every depth chart and every contract year by year from Over The Cap's data via nflverse. Price any player in draft picks and build the deal from both teams' picks, see each team's needs and likely cap casualties, and play out a team's whole offseason: cuts, tags, free agency against rival bids, and a mock draft.",
    facts: [["6,000", "simulated seasons"], ["2,600", "contracts by year"], ["32", "offseasons to play"]],
    stack: ["JavaScript", "Python"],
    cover: { image: "assets/covers/nfl-hub.svg", bg: "#F5F4F0", band: "#013369" }
  },
  {
    title: "MLB Hub",
    hub: true,
    line: "Standings, depth charts five years out, trade value",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-11",
    url: "mlb/",
    fresh: ["mlb/data/hub.json", "Update the MLB hub"],
    action: "Open the hub",
    question: "What does every roster look like in 2030, and who's actually worth his contract?",
    summary: "Projected 2027 standings and playoff odds from FanGraphs Depth Charts, every depth chart rolled forward five seasons as contracts end and prospects arrive, surplus value for every player and prospect with a trade builder, and this winter's free agents against what the market really pays.",
    facts: [["30", "organizations, majors down to A ball"], ["5", "seasons on the year slider"], ["6", "free agent classes in the market model"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/mlb-hub.svg", bg: "#F5F4F0", band: "#002244" }
  },
  {
    title: "NHL Hub",
    hub: true,
    line: "Playoff and Cup odds, lines, ratings and cap sheets",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-11",
    url: "nhl/",
    fresh: ["nhl/data/hub.json", "Update the NHL hub"],
    action: "Open the hub",
    question: "Who's really winning the Cup, who are the best players, and whose contract is worth it?",
    summary: "The rest of the NHL season played out thousands of times from every team's strength, with overtime points, the wild-card format and the playoffs to the Cup. Every team's lines, pairings and goalie split, wins above replacement for every skater and goalie from three seasons of MoneyPuck's expected goals, this season's stats, and every cap sheet with each contract's value against its cap hit.",
    facts: [["6,000", "simulated seasons"], ["790+", "skaters and goalies rated"], ["32", "cap sheets"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/nhl-hub.svg", bg: "#F5F4F0", band: "#002244" }
  },
  {
    title: "NCAAB Hub",
    hub: true,
    line: "A line on every game, team ratings, Naismith Watch and prospects",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-11",
    url: "cbb/",
    fresh: ["cbb/data/hub.json", "Update college basketball"],
    action: "Open the hub",
    question: "Who wins tonight, by how much, and who's the best player in college basketball?",
    summary: "Men's Division I with a line, win probability and total on every game from adjusted efficiency and pace, a spread machine for any two teams on any court, efficiency ratings and an offense-vs-defense chart for all 365 teams, conference races, the Naismith Trophy watch list ranked by production and team strength, the NBA Big Board's college prospects with their next games, and a record of how the hub's lines do.",
    facts: [["365", "teams rated"], ["50", "Naismith candidates ranked"], ["130+", "NBA prospects tracked"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/cbb-hub.svg", bg: "#F5F4F0", band: "#002244" }
  },
  {
    title: "NCAAF Hub",
    hub: true,
    line: "Lines against the book, playoff odds, a projected bracket and the Heisman ladder",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-11",
    url: "cfb/",
    fresh: ["cfb/data/hub.json", "Update college football"],
    action: "Open the hub",
    question: "Who's getting into the 12-team playoff, and where does the hub disagree with the sportsbook this Saturday?",
    summary: "FBS college football with a spread, total and win probability on every game next to the DraftKings line ESPN shows, power ratings for all 138 teams that blend ESPN FPI with the hub's own points model, a spread machine for any matchup, conference races and title-game odds, playoff odds and a projected 12-team bracket from 10,000 simulated seasons under the 2026 rules, a Heisman ladder, the NFL Big Board's college prospects, and a graded record of how the hub's lines do.",
    facts: [["138", "FBS teams rated"], ["10,000", "seasons simulated"], ["185", "NFL prospects tracked"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/cfb-hub.svg", bg: "#F5F4F0", band: "#002244" }
  },
  {
    title: "Tennis Hub",
    hub: true,
    line: "Grand Slam title odds, the draw, and a draft cheat sheet for the Slam pool",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-12",
    url: "tennis/",
    fresh: ["tennis/data/hub.json", "Tennis hub data"],
    action: "Open the hub",
    question: "Who wins the next Slam, and who's worth a pick in the Slam draft?",
    summary: "Elo ratings for both tours from two years of ESPN results, overall and by surface, and the next Grand Slam simulated 20,000 times: title odds, every round's odds and expected match wins for both singles draws, the real draw once it's out, and a cheat sheet ranked the way the Slam draft pool scores.",
    facts: [["2", "tours rated"], ["20,000", "draws simulated"], ["256", "players in the draws"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/tennis-hub.svg", bg: "#F5F4F0", band: "#002244" }
  },
  {
    title: "Big Board",
    // lives under the NBA and NFL hubs now (each hub's Draft tab): listed nowhere, direct links still work
    section: "off",
    line: "Every 2027 draft board, plus a mock draft",
    tag: "Updated daily",
    type: "Simulations",
    released: "2026-11",
    url: "draft/",
    action: "Open the board",
    question: "Where does everyone actually have him?",
    summary: "The 2027 NBA and NFL drafts with every board worth reading rolled into one ranking: Tankathon, ESPN, Bleacher Report, FanSided, SI and NFL Mock Draft Database now, with No Ceilings, KOC, Jeremiah and the rest as they publish. Who's rising, who's sliding, where the boards can't agree, and a mock draft with the real lottery odds, every protected pick, trade offers on the clock and future picks.",
    facts: [["141", "NBA prospects across 5 boards"], ["219", "NFL prospects across 2 boards"], ["12", "protected 2027 NBA firsts, resolved"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/draft.webp", bg: "#F3EFE6", band: "#17191E" }
  },
  {
  title: "The 31st Franchise",
  line: "Build Seattle an NBA team",
    type: "Simulations",
    released: "2026-10",
    url: "31st-franchise/",
    question: "How good a team could Seattle build from what the rest of the NBA leaves unprotected?",
    summary: "Build an NBA expansion roster, navigate the salary cap, and test your decisions across simulated seasons.",
    facts: [["$117.2M", "hard cap in year one"], ["14", "picks, one per NBA team at most"], ["1,000", "simulated seasons behind every grade"]],
    stack: ["JavaScript", "Python", "Monte Carlo simulation"],
    cover: { image: "assets/covers/31st-franchise-seattle.svg", bg: "#00653A", band: "#FFC200" }
  },
  {
    title: "Protected List",
    line: "Protect eight or pay the shield",
    type: "Games",
    released: "2026-12",
    url: "31st-franchise/protect/",
    question: "Which teams should pay three seconds to keep Seattle away from their roster?",
    summary: "The other side of The 31st Franchise: set all 30 NBA teams' protected lists for the 2027 expansion draft, decide who pays the three-second shield, and get graded on every call by the NBA hub's surplus model.",
    facts: [["30", "front offices to run"], ["8", "players protected per team"], ["3", "seconds to shield a roster"]],
    stack: ["JavaScript", "GitHub Actions"],
    cover: { bg: "#002244", band: "#FFC200" }
  },
  {
    title: "Banner 19",
    line: "Run the Celtics front office",
    type: "Simulations",
    released: "2026-10",
    url: "celtics/",
    action: "Run the front office",
    question: "Can Boston get to Banner 19 without lighting money on fire?",
    summary: "Manage the Celtics' roster, salary cap, trades, and draft strategy across simulated seasons.",
    facts: [["$1.7M", "under the tax on day one"], ["29", "front offices, each with its own tax stance"], ["60", "real prospects in the 2027 draft"]],
    stack: ["JavaScript", "Python", "GitHub Actions"],
    cover: { image: "assets/covers/celtics.webp?v=20261112", bg: "#007A33", band: "#BA9653" }
  },
  {
    title: "Paint the Corners",
    homeFeatured: true,
    line: "Out-pitch Pedro vs. the Yankees",
    type: "Games",
    released: "2026-10",
    url: "paint-the-corners/",
    question: "Could you out-pitch Pedro against the 2003 and 2004 Yankees at Fenway?",
    summary: "Pitch against historic Yankees lineups at Fenway, using hitter tendencies and pitch placement.",
    facts: [["14", "real Yankees across two ALCS lineups"], ["25", "spots to aim at, nine in the zone"], ["7", "pitches between Pedro and Papelbon"]],
    stack: ["JavaScript", "Monte Carlo simulation"],
    cover: { image: "assets/covers/paint-the-corners.webp", bg: "#0A1A33", band: "#C8102E" }
  },
  {
    title: "Tempo",
    homeFeatured: true,
    line: "Chess coach, daily puzzles, lessons",
    daily: true,
    tag: "New puzzles every day",
    type: "Games",
    released: "2026-10",
    url: "tempo/",
    question: "Could I get a chess coach like the paid apps have, without the subscription?",
    summary: "Play Stockfish at six levels while a coach grades every move and explains the better one, then train with a daily five, Puzzle Rush, lessons and endgames to play out.",
    facts: [["5,000", "real puzzles, rated 600 to 2400"], ["16", "lessons, forks to rook endgames"], ["6", "bot levels, Rookie to Master"]],
    stack: ["JavaScript", "Stockfish (WebAssembly)", "chess.js"],
    cover: { image: "assets/covers/tempo.webp?v=20261112", bg: "#EDF0EA", band: "#87A097" }
  },
  {
    title: "The Degenerate Trail",
    line: "Get Nick home through Montreal",
    type: "Games",
    released: "2026-10",
    url: "degenerate-trail/",
    question: "Can Nick make it eight blocks home through Montreal before the night wins?",
    summary: "An Oregon Trail-style browser game. Walk Nick home, dodge distractions, keep his energy, phone and cash alive, and talk your way through the encounters along the way.",
    facts: [["8", "blocks between the bar and home"], ["4:00", "on the clock before it's over"], ["5", "endings to discover"]],
    stack: ["JavaScript", "HTML Canvas"],
    cover: { image: "assets/covers/degenerate-trail.webp", bg: "#101916", band: "#D8EE82" },
    hidden: true,
    members: true,
    section: "off"
  },
  {
    title: "Dynasty Mode",
    line: "Seattle, season after season",
    hidden: true,
    action: "Open beta",
    type: "Simulations",
    status: "building",
    url: "franchise-mode/",
    question: "Can Seattle turn an expansion roster into a contender, season after season?",
    summary: "A multi-season front-office simulation with drafts, trades, and free agency.",
    stack: ["JavaScript", "Python"],
    cover: { image: "assets/covers/dynasty-mode.svg", bg: "#10251f", band: "#d6b46e" }
  },
  {
    title: "Chat with Nick",
    line: "An on-demand Nick",
    type: "Social Tools",
    released: "2026-10",
    url: "nick-chat/",
    question: "What if the group chat had an on-demand Nick?",
    summary: "A simple chat prototype inspired by Nick’s catchphrases and texting style. Try a conversation with scripted, topic-matched replies.",
    action: "Chat with Nick",
    stack: ["JavaScript"],
    cover: { image: "assets/covers/nick-chat.webp", bg: "#e8ebf2", band: "#596579" },
    hidden: true,
    members: true,
    section: "off"
  },
  {
    title: "Trade Analyzer",
    line: "Who actually wins this trade",
    hidden: true,
    type: "Fantasy Leagues",
    released: "2026-10",
    url: "trade-analyzer/",
    action: "Analyze a trade",
    question: "Who wins this trade under your league's actual rules?",
    summary: "Connect an ESPN league, build an offer from two real rosters, and compare lineups and keeper costs before and after. Needs a browser extension.",
    stack: ["JavaScript", "Browser extension", "Supabase"],
    cover: { image: "assets/covers/trade-analyzer.webp", bg: "#F5F1E8", band: "#173A31" }

  },
  {
    title: "Jellycat Battle Club",
    line: "Lucy's Jellycat adventure",
    section: "kids",
    type: "Games",
    released: "2026-10",
    url: "jellycat-battle/",
    action: "Start the adventure",
    question: "What if the plush on the shelf had to battle for its spot?",
    summary: "Lucy’s game, designed by Lucy and built with her dad. Name your first Jellycat, explore a pixel-art village, and step into the tall grass to find a battle. Win to bring new friends home, help the neighbors with their stories, and fill your collector’s notebook. Unofficial and fan-made.",
    facts: [["150", "Jellycats to collect"], ["15", "story quests"], ["6", "skill games to master"]],
    stack: ["JavaScript"],
    cover: { image: "assets/covers/jellycat-battle.webp", bg: "#F9F1E8", band: "#64398E" }
  },
  {
    title: "Wild Bloom Isles",
    line: "Charlotte's design studio",
    section: "kids",
    type: "Games",
    released: "2026-10",
    url: "wild-bloom-isles/",
    external: false,
    action: "Open the design studio",
    question: "What would a home that is entirely yours look like?",
    summary: "Charlotte’s game, designed by Charlotte and built with her dad. Build a whole house room by room, from a kitchen to a beauty parlor, decorate every corner with wallpaper, paint and her own art, design the yard, and grow a whole island village. Cow, who just learned to talk, is her guide and hands out stickers for design missions.",
    stack: ["JavaScript", "SVG"],
    cover: { image: "assets/covers/wild-bloom-isles-studio.webp", bg: "#F4F1E8", band: "#B8788B" }
  },
  {
    title: "Fighting Warriors",
    line: "Lucy's soccer game",
    section: "kids",
    type: "Games",
    released: "2026-12",
    url: "fighting-warriors/",
    action: "Take the kick",
    question: "Can Solar get it past the goalie in neon yellow?",
    summary: "Lucy’s game, designed by Lucy and built with her dad. Pick Solar's jersey (black, red, white or turquoise), play as the kicker or the goalie, pick Rookie, Pro or Superstar, and time your kick past the goalie in neon yellow, or dive to stop the other team's shots. Every goal gets a round of applause and a disco dance under the lights, and every three goals brings a new level: defenders, wind, new kick spots, golden balls and a goalie who dives (and curveballs and fake kicks when Solar is in goal).",
    stack: ["JavaScript", "SVG"],
    cover: { image: "assets/covers/fighting-warriors.webp", bg: "#0F2238", band: "#1FC3C0" }
  },
  {
    title: "Amélie",
    line: "Charlotte's ballet world tour",
    section: "kids",
    type: "Games",
    released: "2026-12",
    url: "amelie/",
    action: "Take the stage",
    question: "Can Amélie dance Swan Lake at the Paris opera?",
    summary: "Charlotte’s game, designed by Charlotte and built with her dad. Dress Amélie, a stylish French ballerina, in tutus, rehearsal clothes or her cozy ballerina pants, decorate her Paris dance studio and practice sixteen moves, then take her on a world tour of ten grand stages, from the Paris opera to St. Petersburg, London, Milan, New York, Madrid, Vienna, Copenhagen, Tokyo and Sydney, earning bouquets and a passport stamp in every city, keep a photo album of her best poses, and follow The Music Box, a ten-chapter Nutcracker story about the Mouse King's stolen golden notes.",
    stack: ["JavaScript", "Web Audio"],
    cover: { image: "assets/covers/amelie.webp", bg: "#FBF6EF", band: "#B8667A" }
  },
  {
    title: "Hide the Elf",
    line: "Find Pip before he giggles",
    section: "kids",
    type: "Games",
    released: "2026-12",
    url: "hide-the-elf/",
    action: "Start looking",
    question: "Where in the cottage is Pip?",
    summary: "A 3D hide-and-seek game. Pip the elf picks a hiding spot in a snowy cottage or out in the yard, and a meter tells you if you're getting hotter or colder as you walk around. Works on a phone too.",
    facts: [["35", "hiding spots"], ["10", "rooms to search"], ["1", "snowman in the way"]],
    stack: ["JavaScript", "Three.js"],
    cover: { image: "assets/covers/hide-the-elf.webp", bg: "#12263A", band: "#D7263D" }
  }
];
