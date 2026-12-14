// Static content: race distances, motivation lines and coaching notes.
window.RC_DATA = (() => {
  const DIST = {
    '5k':   { label: '5K',            km: 5,       minWeeks: 6,  idealWeeks: 10, maxWeeks: 16, peakKm: 30, peakLong: 10, taper: 1 },
    '10k':  { label: '10K',           km: 10,      minWeeks: 6,  idealWeeks: 12, maxWeeks: 18, peakKm: 40, peakLong: 15, taper: 1 },
    'half': { label: 'Half marathon', km: 21.0975, minWeeks: 8,  idealWeeks: 14, maxWeeks: 20, peakKm: 50, peakLong: 20, taper: 2 },
    'full': { label: 'Marathon',      km: 42.195,  minWeeks: 12, idealWeeks: 18, maxWeeks: 24, peakKm: 65, peakLong: 32, taper: 3 },
  };

  // Shown one at a time on the dashboard. Attributed lines are well-known public quotes.
  const QUOTES = [
    ['The miracle isn’t that I finished. The miracle is that I had the courage to start.', 'John Bingham'],
    ['Run when you can, walk if you have to, crawl if you must; just never give up.', 'Dean Karnazes'],
    ['It’s at the borders of pain and suffering that the men are separated from the boys.', 'Emil Zátopek'],
    ['Pain is inevitable. Suffering is optional.', 'Haruki Murakami'],
    ['The body achieves what the mind believes.', 'Running proverb'],
    ['No human is limited.', 'Eliud Kipchoge'],
    ['Only the disciplined ones in life are free.', 'Eliud Kipchoge'],
    ['Easy days easy, hard days hard. Most runners get both wrong.', 'Coaching rule of thumb'],
    ['You don’t have to go fast. You just have to go.', 'Running proverb'],
    ['Consistency beats intensity. Show up again tomorrow.', 'Coaching rule of thumb'],
    ['The long run is where the race is built. The race is just the receipt.', 'Runner Coach'],
    ['Every kilometre you bank now is one you won’t have to find on race day.', 'Runner Coach'],
    ['Rest is training too. Muscles grow between the runs, not during them.', 'Runner Coach'],
    ['Nobody remembers the weather on the day they set a personal best.', 'Runner Coach'],
    ['Small runs, done often, make big races possible.', 'Runner Coach'],
    ['Start slower than you want to. Finish faster than you thought you could.', 'Runner Coach'],
    ['The hardest step is the one out the front door.', 'Running proverb'],
    ['A missed run is a data point, not a verdict. Pick up where the plan is today.', 'Runner Coach'],
    ['Run the mile you are in.', 'Running proverb'],
    ['Trust the training. The work is already in your legs.', 'Runner Coach'],
  ];

  const PHASE_FOCUS = {
    Base:  'Build the habit and the engine. Almost everything is conversational pace; strides keep your legs quick. Resist racing your easy runs.',
    Build: 'Workouts get specific. Hit the quality sessions at the target effort, keep the easy days truly easy so you can absorb them.',
    Peak:  'Your biggest weeks. Long runs and race-pace work rehearse the real thing: practise your race fuelling, shoes and kit now.',
    Taper: 'Volume drops, a little intensity stays. Feeling restless or sluggish is normal. Sleep more, don’t cram extra runs.',
    Race:  'Race week. Nothing new: no new shoes, food or gels. Lay out your kit, check the start time and logistics, and trust the work.',
  };

  // Coaching notes. "all" applies to every distance; keyed lists add distance-specific points.
  const NOTES = {
    prepare: {
      title: 'Prepare',
      all: [
        ['Shoes and kit', ['Run in shoes with fewer than about 600–800 km on them; replace worn ones at least 4 weeks before race day so they’re broken in.', 'Test every piece of race-day kit (socks, shorts, bra, belt, watch screen) on a long run first.', 'Anti-chafe balm on feet, thighs and underarms for anything over an hour.']],
        ['Warm-up and strength', ['Before quality sessions: 10–15 min easy jog, dynamic drills (leg swings, high knees, A-skips), 4×20 s strides.', '2 short strength sessions a week (squats, lunges, calf raises, glute bridges, planks) reduce injury risk and improve economy.', 'Keep strength on easy or rest days, never the day before a long run.']],
        ['Listen to your body', ['Muscle soreness that eases as you warm up is normal. Sharp, localised pain that worsens while running is not: stop and rest.', 'Persistent pain over 3–5 days, swelling, or pain at night: see a physio or doctor.', 'If you’re ill above the neck (sniffles), easy running is usually fine. Fever or chest symptoms: rest.']],
      ],
      full: [['Marathon specifics', ['Practise taking a gel or carbs every 30–45 min on long runs over 90 min; your gut needs training too.', 'Do at least one long run at your planned race-start time of day.']]],
      half: [['Half specifics', ['Rehearse your race fuelling on long runs over 75 min: one or two gels is typical for a half.']]],
    },
    diet: {
      title: 'Diet',
      all: [
        ['Daily eating', ['Build meals around carbohydrate (rice, noodles, potatoes, oats, bread, fruit) on training days; your muscles run on glycogen.', 'Protein at every meal, roughly 1.4–1.8 g per kg body weight per day, helps repair.', 'Plenty of vegetables and fruit for micronutrients; iron (red meat, legumes, leafy greens) matters for runners.']],
        ['Around runs', ['Easy run under an hour: water is enough; eat normally.', 'Quality or long run: a small carb snack 1–2 h before (banana, toast with honey).', 'Within about an hour after hard or long runs: carbs plus 20–30 g protein (milk, yoghurt, rice and egg, a sandwich).']],
        ['Hydration', ['Drink to thirst on most days; urine pale yellow is a reasonable check.', 'In heat or runs over 60–90 min, add electrolytes (sodium) to your fluids.', 'Don’t over-drink: forcing large amounts of plain water on long efforts can be dangerous.']],
      ],
      full: [['Carb loading', ['From 2–3 days before the race, raise carbohydrate to roughly 8–10 g per kg body weight per day; cut fibre and fat a bit to make room.', 'During the race aim for about 30–60 g carbs per hour (some trained runners use up to 90 g), in the form you’ve practised.']]],
      half: [['Before the race', ['Extra carbs the day before (an extra carb-heavy meal is enough).', 'During: one or two gels or equivalent if you’ll be out longer than about 75–90 min.']]],
    },
    recovery: {
      title: 'Recovery',
      all: [
        ['Sleep', ['Sleep is the strongest recovery tool you have: aim for 7–9 h, more in peak weeks.', 'A short nap helps on double-workout or high-stress days.']],
        ['Easy means easy', ['Easy runs should feel conversational: you can talk in full sentences.', 'If your heart rate or effort is high on an easy day, slow down or walk breaks are fine.', 'A run swapped for rest when you’re wrecked is a good decision, not a failure.']],
        ['Missed sessions', ['Missed one run: just carry on with the plan, don’t double up.', 'Missed a week: repeat the previous week before moving on.', 'Missed more than two weeks: reduce the goal or move the race date (Goal tab).']],
      ],
    },
    raceday: {
      title: 'Race day',
      all: [
        ['The night before', ['Lay out bib, pins, shoes, kit, watch, gels. Charge the watch.', 'Familiar dinner, not too late, nothing new.', 'Check start time, transport and bag drop.']],
        ['Morning', ['Eat a familiar breakfast 2–3 h before (mostly carbs).', 'Arrive early enough for toilets and a 10 min easy warm-up (shorter for longer races).']],
        ['Pacing', ['Start at or slightly slower than goal pace for the first 2–3 km; adrenaline makes fast feel easy.', 'Aim for even or slightly negative splits.', 'If it’s hot, add 10–30 s/km to your goal pace and drink at every station.']],
      ],
      full: [['Marathon', ['The race begins at 30 km. Bank patience, not time, in the first half.', 'Take carbs early (from 30–45 min), not when you already feel empty.']]],
      '5k': [['5K', ['Warm up properly (15 min jog + strides): a 5K starts hard from the gun.', 'Middle kilometres hurt the most; focus on form and the runner ahead.']]],
    },
  };

  return { DIST, QUOTES, PHASE_FOCUS, NOTES };
})();
