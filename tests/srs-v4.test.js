const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const { loadFrontendCode } = require('./helpers/load-frontend.js');
const appJsCode = loadFrontendCode();

function setupV4Env() {
  const mockStorageData = {
    decks: [{ id: 'deck_v4', name: 'V4 SRS Test Deck', folderPath: '/test/v4' }],
    cards: { deck_v4: {} },
    history: {}
  };

  const context = {
    window: {},
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    navigator: { userAgent: 'test-srs-v4' },
    location: { search: '' },
    console,
    setTimeout,
    clearTimeout,
    Date: global.Date
  };

  context.window.document = context.document;
  context.window.location = context.location;
  context.window.navigator = context.navigator;

  vm.createContext(context);
  const exported = vm.runInContext(
    appJsCode + '\n;({ localDateStr, ReviewHistory, CardManager, DeckManager, Storage, SessionManager, FlashRecallManager })',
    context
  );

  exported.Storage.getDecks = () => mockStorageData.decks;
  exported.Storage.saveDecks = (d) => { mockStorageData.decks = d; };
  exported.Storage.getCards = () => mockStorageData.cards;
  exported.Storage.saveCards = (c) => { mockStorageData.cards = c; };
  exported.Storage.getHistory = () => mockStorageData.history;
  exported.Storage.saveHistory = (h) => { mockStorageData.history = h; };
  exported.Storage.syncToDisk = async () => ({ success: true });

  exported.DeckManager.decks = mockStorageData.decks;
  exported.CardManager.cards = mockStorageData.cards;
  exported.ReviewHistory.history = mockStorageData.history;

  return { ...exported, mockStorageData };
}

test('V4 SRS Phase 1 Core Math', async (t) => {
  const FIXED_NOW = new Date(2027, 0, 15, 12, 0, 0);

  await t.test('1. New-card intervals & ease defaults (hard: 1d/1.5, medium: 3d/2.0, easy: 7d/2.3)', () => {
    const { CardManager } = setupV4Env();

    const hard = CardManager.rateCard('deck_v4', 'n_hard', 'n_hard.png', 'hard', 120, { now: FIXED_NOW });
    assert.equal(hard.interval, 1);
    assert.equal(hard.easeFactor, 1.5);
    assert.equal(hard.consecutiveSuccesses, 0);

    const med = CardManager.rateCard('deck_v4', 'n_med', 'n_med.png', 'medium', 120, { now: FIXED_NOW });
    assert.equal(med.interval, 3);
    assert.equal(med.easeFactor, 2.0);
    assert.equal(med.consecutiveSuccesses, 1);

    const easy = CardManager.rateCard('deck_v4', 'n_easy', 'n_easy.png', 'easy', 120, { now: FIXED_NOW });
    assert.equal(easy.interval, 7);
    assert.equal(easy.easeFactor, 2.3);
    assert.equal(easy.consecutiveSuccesses, 1);
  });

  await t.test('2. Reviewed-card hard grows to round(10 * 1.15) = 12d and ease drops by 0.15 floored at 1.4', () => {
    const { CardManager } = setupV4Env();

    CardManager.cards.deck_v4.rev_hard = {
      imageId: 'rev_hard',
      imageName: 'rev_hard.png',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 1.5,
      consecutiveSuccesses: 2,
      dueDate: '2027-01-15',
      reviewCount: 3,
      lapses: 0,
      tags: []
    };

    const res1 = CardManager.rateCard('deck_v4', 'rev_hard', 'rev_hard.png', 'hard', 120, { now: FIXED_NOW });
    assert.equal(res1.interval, 12);
    assert.equal(res1.easeFactor, 1.4, '1.5 - 0.15 clamped to 1.4 floor');
    assert.equal(res1.consecutiveSuccesses, 0);

    const res2 = CardManager.rateCard('deck_v4', 'rev_hard', 'rev_hard.png', 'hard', 120, { now: FIXED_NOW });
    assert.equal(res2.easeFactor, 1.4, 'Never drops below 1.4 floor');
  });

  await t.test('3. maxInterval caps positive intervals at 180 days and maxEase caps at 2.8', () => {
    const { CardManager } = setupV4Env();

    CardManager.cards.deck_v4.cap_card = {
      imageId: 'cap_card',
      imageName: 'cap_card.png',
      difficulty: 'easy',
      interval: 150,
      easeFactor: 2.75,
      consecutiveSuccesses: 5,
      dueDate: '2027-01-15',
      reviewCount: 8,
      lapses: 0,
      tags: []
    };

    const res = CardManager.rateCard('deck_v4', 'cap_card', 'cap_card.png', 'easy', 180, { now: FIXED_NOW });
    assert.equal(res.interval, 180);
    assert.equal(res.easeFactor, 2.8);

    const resAgain = CardManager.rateCard('deck_v4', 'cap_card', 'cap_card.png', 'again', 180, { now: FIXED_NOW });
    assert.equal(resAgain.interval, 0);
    assert.equal(resAgain.easeFactor, 2.6);
  });

  await t.test('4. Ebbinghaus relearning savings preserves preLapseInterval and graduates cleanly', () => {
    const { CardManager } = setupV4Env();

    CardManager.cards.deck_v4.lapse_card = {
      imageId: 'lapse_card',
      imageName: 'lapse_card.png',
      difficulty: 'medium',
      interval: 20,
      easeFactor: 2.2,
      consecutiveSuccesses: 3,
      dueDate: '2027-01-15',
      reviewCount: 5,
      lapses: 0,
      tags: []
    };

    const lapsed = CardManager.rateCard('deck_v4', 'lapse_card', 'lapse_card.png', 'again', 120, { now: FIXED_NOW });
    assert.equal(lapsed.interval, 0);
    assert.equal(lapsed.preLapseInterval, 20);
    assert.equal(lapsed.easeFactor, 2.0);

    const graduated = CardManager.rateCard('deck_v4', 'lapse_card', 'lapse_card.png', 'medium', 120, { now: FIXED_NOW });
    assert.equal(graduated.interval, 5, 'round(20 * 0.25) = 5d');
    assert.equal(graduated.preLapseInterval, 0, 'preLapseInterval cleared upon graduation');
    assert.equal(graduated.consecutiveSuccesses, 1);

    // Easy graduation from savingsBase = 5 -> round(5 * 1.3) = 7
    CardManager.cards.deck_v4.lapse_easy = {
      imageId: 'lapse_easy',
      difficulty: 'again',
      interval: 0,
      preLapseInterval: 20,
      easeFactor: 2.0,
      consecutiveSuccesses: 0,
      reviewCount: 4,
      lapses: 1,
      tags: []
    };
    const gradEasy = CardManager.rateCard('deck_v4', 'lapse_easy', 'lapse_easy.png', 'easy', 120, { now: FIXED_NOW });
    assert.equal(gradEasy.interval, 7);
    assert.equal(gradEasy.preLapseInterval, 0);

    // preLapseInterval < 4 falls back to normal prevInterval = 1
    CardManager.cards.deck_v4.lapse_small = {
      imageId: 'lapse_small',
      difficulty: 'again',
      interval: 0,
      preLapseInterval: 3,
      easeFactor: 2.0,
      consecutiveSuccesses: 0,
      reviewCount: 2,
      lapses: 1,
      tags: []
    };
    const gradSmall = CardManager.rateCard('deck_v4', 'lapse_small', 'lapse_small.png', 'medium', 120, { now: FIXED_NOW });
    assert.equal(gradSmall.interval, 2, 'Treated as basePrevInterval=1 -> max(2, round(1 * 2.0)) = 2');
    assert.equal(gradSmall.preLapseInterval, 0);
  });

  await t.test('5. Overdue bonus scales effectiveInterval and caps at 2.5x', () => {
    const { CardManager } = setupV4Env();

    // 10d card, 10d overdue on medium -> effectiveInterval = 15, interval = round(15 * 2.0) = 30
    CardManager.cards.deck_v4.overdue_10 = {
      imageId: 'overdue_10',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      consecutiveSuccesses: 0,
      dueDate: '2027-01-05',
      reviewCount: 3,
      lapses: 0,
      tags: []
    };
    const res10 = CardManager.rateCard('deck_v4', 'overdue_10', 'overdue_10.png', 'medium', 120, { now: FIXED_NOW });
    assert.equal(res10.interval, 30);

    // 10d card, 100d overdue on medium -> effectiveInterval capped at 2.5 * 10 = 25, interval = round(25 * 2.0) = 50
    CardManager.cards.deck_v4.overdue_100 = {
      imageId: 'overdue_100',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      consecutiveSuccesses: 0,
      dueDate: '2026-10-07',
      reviewCount: 3,
      lapses: 0,
      tags: []
    };
    const res100 = CardManager.rateCard('deck_v4', 'overdue_100', 'overdue_100.png', 'medium', 120, { now: FIXED_NOW });
    assert.equal(res100.interval, 50);
  });

  await t.test('6. Leech soft-landing auto-tags #leech and sets isLeech at 4th lapse without duplicates', () => {
    const { CardManager } = setupV4Env();

    CardManager.cards.deck_v4.leech_test = {
      imageId: 'leech_test',
      difficulty: 'medium',
      interval: 6,
      easeFactor: 2.0,
      consecutiveSuccesses: 0,
      reviewCount: 5,
      lapses: 2,
      tags: ['hands']
    };

    const third = CardManager.rateCard('deck_v4', 'leech_test', 'leech_test.png', 'again', 120, { now: FIXED_NOW });
    assert.equal(third.lapses, 3);
    assert.equal(third.isLeech, false);
    assert.equal(third.tags.includes('leech'), false);

    const fourth = CardManager.rateCard('deck_v4', 'leech_test', 'leech_test.png', 'again', 120, { now: FIXED_NOW });
    assert.equal(fourth.lapses, 4);
    assert.equal(fourth.isLeech, true);
    assert.deepEqual(Array.from(fourth.tags), ['hands', 'leech']);

    const fifth = CardManager.rateCard('deck_v4', 'leech_test', 'leech_test.png', 'again', 120, { now: FIXED_NOW });
    assert.equal(fifth.lapses, 5);
    assert.equal(fifth.isLeech, true);
    assert.equal(fifth.tags.filter(tag => tag === 'leech').length, 1, 'No duplicate leech tag');
  });

  await t.test('7. Category-relative time ratio replaces hardcoded 45s cap (fast-pass and heavy-struggle guards)', () => {
    const { CardManager } = setupV4Env();

    // Seed 5 #hands cards at ~240s median
    for (let i = 0; i < 5; i++) {
      CardManager.cards.deck_v4[`hands_${i}`] = {
        imageId: `hands_${i}`,
        difficulty: 'medium',
        interval: 4,
        easeFactor: 2.0,
        lastStudyDuration: 240,
        tags: ['hands']
      };
    }
    // Seed 5 #gesture cards at ~60s median
    for (let i = 0; i < 5; i++) {
      CardManager.cards.deck_v4[`gesture_${i}`] = {
        imageId: `gesture_${i}`,
        difficulty: 'medium',
        interval: 4,
        easeFactor: 2.0,
        lastStudyDuration: 60,
        tags: ['gesture']
      };
    }

    assert.equal(CardManager.getCategoryMedianDuration('deck_v4', ['hands']), 240);
    assert.equal(CardManager.getCategoryMedianDuration('deck_v4', ['gesture']), 60);

    // New #hands card rated easy in 60s (timeRatio = 0.25 < 0.5) -> capped at 5d
    CardManager.cards.deck_v4.new_hands = { imageId: 'new_hands', tags: ['hands'], reviewCount: 0 };
    const handsEasy = CardManager.rateCard('deck_v4', 'new_hands', 'new_hands.png', 'easy', 60, { now: FIXED_NOW });
    assert.equal(handsEasy.interval, 5);

    // New #gesture card rated easy in 60s (timeRatio = 1.0) -> full 7d
    CardManager.cards.deck_v4.new_gesture = { imageId: 'new_gesture', tags: ['gesture'], reviewCount: 0 };
    const gestureEasy = CardManager.rateCard('deck_v4', 'new_gesture', 'new_gesture.png', 'easy', 60, { now: FIXED_NOW });
    assert.equal(gestureEasy.interval, 7);

    // Reviewed #gesture card (prevReviews = 1 < 2) rated easy in 20s (timeRatio = 0.33 < 0.5) -> 1.15x instead of 1.3x
    CardManager.cards.deck_v4.rev_gesture_fast = {
      imageId: 'rev_gesture_fast',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      dueDate: '2027-01-15',
      reviewCount: 1,
      tags: ['gesture']
    };
    const revFast = CardManager.rateCard('deck_v4', 'rev_gesture_fast', 'rev_gesture_fast.png', 'easy', 20, { now: FIXED_NOW });
    assert.equal(revFast.interval, 23, 'round(10 * 2.0 * 1.15) = 23');

    // Heavy-struggle guard: medium with timeRatio > 1.75 dampens growth by 0.90
    CardManager.cards.deck_v4.rev_gesture_slow = {
      imageId: 'rev_gesture_slow',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      dueDate: '2027-01-15',
      reviewCount: 2,
      tags: ['gesture']
    };
    const revSlow = CardManager.rateCard('deck_v4', 'rev_gesture_slow', 'rev_gesture_slow.png', 'medium', 120, { now: FIXED_NOW });
    assert.equal(revSlow.interval, 18, 'round(round(10 * 2.0) * 0.90) = 18');
  });

  await t.test('8. getProjectedInterval matches rateCard base interval across all cases', () => {
    const cases = [
      { id: 'c_new', seed: null, difficulty: 'hard', dur: 120 },
      { id: 'c_new_m', seed: null, difficulty: 'medium', dur: 120 },
      { id: 'c_new_e', seed: null, difficulty: 'easy', dur: 120 },
      { id: 'c_new_a', seed: null, difficulty: 'again', dur: 120 },
      {
        id: 'c_rev_h',
        seed: { difficulty: 'medium', interval: 10, easeFactor: 2.0, dueDate: '2027-01-05', reviewCount: 3, tags: [] },
        difficulty: 'hard',
        dur: 120
      },
      {
        id: 'c_rev_m',
        seed: { difficulty: 'medium', interval: 10, easeFactor: 2.0, dueDate: '2027-01-05', reviewCount: 3, tags: [] },
        difficulty: 'medium',
        dur: 120
      },
      {
        id: 'c_rev_e',
        seed: { difficulty: 'medium', interval: 10, easeFactor: 2.0, dueDate: '2027-01-05', reviewCount: 3, tags: [] },
        difficulty: 'easy',
        dur: 120
      },
      {
        id: 'c_lapse_m',
        seed: { difficulty: 'again', interval: 0, preLapseInterval: 20, easeFactor: 2.0, reviewCount: 5, lapses: 1, tags: [] },
        difficulty: 'medium',
        dur: 120
      }
    ];

    for (const c of cases) {
      const { CardManager } = setupV4Env();
      if (c.seed) {
        CardManager.cards.deck_v4[c.id] = { imageId: c.id, ...c.seed };
      }
      const projected = CardManager.getProjectedInterval('deck_v4', c.id, c.difficulty, c.dur, { now: FIXED_NOW });
      const actual = CardManager.rateCard('deck_v4', c.id, `${c.id}.png`, c.difficulty, c.dur, { now: FIXED_NOW, disableFuzz: true });
      if (c.difficulty === 'again') {
        assert.equal(projected, '<10m');
        assert.equal(actual.interval, 0);
      } else {
        assert.equal(projected, actual.interval, `Mismatch for ${c.id} (${c.difficulty})`);
      }
    }
  });

  await t.test('9. Legacy cards missing V4 fields migrate cleanly without throwing', () => {
    const { CardManager } = setupV4Env();

    CardManager.cards.deck_v4.legacy_card = {
      imageId: 'legacy_card',
      imageName: 'legacy.png',
      difficulty: 'medium',
      interval: 8,
      reviewCount: 2
      // Intentionally omits preLapseInterval, consecutiveSuccesses, lastStudyDuration, isLeech, easeFactor, tags, dueDate
    };

    assert.doesNotThrow(() => {
      const res = CardManager.rateCard('deck_v4', 'legacy_card', 'legacy.png', 'medium', 90, { now: FIXED_NOW });
      assert.equal(res.interval, 16, 'Defaults missing easeFactor to 2.0 -> 8 * 2.0 = 16');
      assert.equal(res.preLapseInterval, 0);
      assert.equal(res.isLeech, false);
      assert.deepEqual(Array.from(res.tags), []);
      assert.equal(res.lastStudyDuration, 90);
      assert.equal(res.consecutiveSuccesses, 2);
    });
  });
});

test('V4 SRS Phase 2 Load-Balanced Fuzz & Telemetry', async (t) => {
  const FIXED_NOW = new Date(2027, 0, 15, 12, 0, 0);

  function addDaysStr(localDateStrFn, baseDate, days) {
    const d = new Date(baseDate);
    d.setDate(d.getDate() + days);
    return localDateStrFn(d);
  }

  await t.test('1. Intervals < 4 days are never fuzzed', () => {
    const { CardManager, localDateStr } = setupV4Env();
    const day3 = addDaysStr(localDateStr, FIXED_NOW, 3);
    for (let i = 0; i < 8; i++) {
      CardManager.cards.deck_v4[`heavy_${i}`] = {
        imageId: `heavy_${i}`,
        difficulty: 'medium',
        dueDate: day3,
        lastStudyDuration: 300,
        tags: ['anatomy']
      };
    }

    assert.equal(CardManager._applyLoadBalancedFuzz('deck_v4', 'new_c', 0, ['anatomy'], 300, FIXED_NOW), 0);
    assert.equal(CardManager._applyLoadBalancedFuzz('deck_v4', 'new_c', 1, ['anatomy'], 300, FIXED_NOW), 1);
    assert.equal(CardManager._applyLoadBalancedFuzz('deck_v4', 'new_c', 2, ['anatomy'], 300, FIXED_NOW), 2);
    assert.equal(CardManager._applyLoadBalancedFuzz('deck_v4', 'new_c', 3, ['anatomy'], 300, FIXED_NOW), 3);
  });

  await t.test('2. Heavy Day +10 load-balances a baseInterval=10 card to an adjacent lighter day within [9..11]', () => {
    const { CardManager, localDateStr } = setupV4Env();
    const day10 = addDaysStr(localDateStr, FIXED_NOW, 10);
    for (let i = 0; i < 10; i++) {
      CardManager.cards.deck_v4[`anat_${i}`] = {
        imageId: `anat_${i}`,
        difficulty: 'medium',
        dueDate: day10,
        lastStudyDuration: 300,
        tags: ['anatomy']
      };
    }

    const chosen = CardManager._applyLoadBalancedFuzz('deck_v4', 'anat_new', 10, ['anatomy'], 300, FIXED_NOW);
    assert.ok(chosen >= 9 && chosen <= 11, `Expected chosen day in [9..11], got ${chosen}`);
    assert.notEqual(chosen, 10, 'Should move off overloaded Day +10');

    // Also verify rateCard applies fuzz unless disableFuzz: true, while getProjectedInterval stays deterministic
    CardManager.cards.deck_v4.target_card = {
      imageId: 'target_card',
      difficulty: 'medium',
      interval: 5,
      easeFactor: 2.0,
      dueDate: localDateStr(FIXED_NOW),
      reviewCount: 2,
      tags: ['anatomy']
    };
    assert.equal(CardManager.getProjectedInterval('deck_v4', 'target_card', 'medium', 300, { now: FIXED_NOW }), 10);
    const fuzzed = CardManager.rateCard('deck_v4', 'target_card', 'target.png', 'medium', 300, { now: FIXED_NOW });
    assert.notEqual(fuzzed.interval, 10, 'rateCard applies load-balanced fuzz by default');
    assert.ok(fuzzed.interval >= 9 && fuzzed.interval <= 11);
  });

  await t.test('3. Same-tag interleaving prefers Day +11 (#gesture) over Day +10 (#hands) when time load is equal', () => {
    const { CardManager, localDateStr } = setupV4Env();
    const day9 = addDaysStr(localDateStr, FIXED_NOW, 9);
    const day10 = addDaysStr(localDateStr, FIXED_NOW, 10);
    const day11 = addDaysStr(localDateStr, FIXED_NOW, 11);

    // Block Day +9 heavily so only Day +10 and Day +11 compete evenly on time load
    for (let i = 0; i < 6; i++) {
      CardManager.cards.deck_v4[`d9_${i}`] = {
        imageId: `d9_${i}`,
        difficulty: 'medium',
        dueDate: day9,
        lastStudyDuration: 300,
        tags: ['portrait']
      };
    }
    // Day +10: 2 #hands cards (300s each = 600s)
    for (let i = 0; i < 2; i++) {
      CardManager.cards.deck_v4[`d10_${i}`] = {
        imageId: `d10_${i}`,
        difficulty: 'medium',
        dueDate: day10,
        lastStudyDuration: 300,
        tags: ['hands']
      };
    }
    // Day +11: 2 #gesture cards (300s each = 600s)
    for (let i = 0; i < 2; i++) {
      CardManager.cards.deck_v4[`d11_${i}`] = {
        imageId: `d11_${i}`,
        difficulty: 'medium',
        dueDate: day11,
        lastStudyDuration: 300,
        tags: ['gesture']
      };
    }

    const chosen = CardManager._applyLoadBalancedFuzz('deck_v4', 'hands_new', 10, ['hands'], 300, FIXED_NOW);
    assert.equal(chosen, 11, 'Same-tag penalty (3.5/card) outweighs 1-day distance penalty (0.15)');
  });

  await t.test('4. ReviewHistory accumulates studySeconds and migrates legacy flat-number entries cleanly', () => {
    const { ReviewHistory, CardManager, localDateStr } = setupV4Env();
    const todayStr = localDateStr(FIXED_NOW);

    assert.equal(ReviewHistory.getTodayStudySeconds('deck_v4', FIXED_NOW), 0);

    // Seed legacy flat number entry
    ReviewHistory.history.deck_v4 = { [todayStr]: 3 };
    assert.equal(ReviewHistory.getTodayStudySeconds('deck_v4', FIXED_NOW), 0, 'Flat number returns 0 studySeconds safely');
    assert.deepEqual({ ...ReviewHistory.getCounts('deck_v4', todayStr) }, { new: 0, review: 3, total: 3 });

    ReviewHistory.record('deck_v4', true, FIXED_NOW, 120);
    ReviewHistory.record('deck_v4', false, FIXED_NOW, 90.4);
    assert.equal(ReviewHistory.getTodayStudySeconds('deck_v4', FIXED_NOW), 210);
    const counts = ReviewHistory.getCounts('deck_v4', todayStr);
    assert.equal(counts.new, 1);
    assert.equal(counts.review, 4);
    assert.equal(counts.total, 5);
    assert.equal(ReviewHistory.getGlobalHistory()[todayStr], 5);

    // rateCard passes studyDuration into ReviewHistory.record
    CardManager.rateCard('deck_v4', 'telemetry_card', 'tel.png', 'medium', 45, { now: FIXED_NOW });
    assert.equal(ReviewHistory.getTodayStudySeconds('deck_v4', FIXED_NOW), 255);
  });
});

test('V4 SRS Phase 3 Daily Budget, Recall Boost & Mastery Challenge', async (t) => {
  const FIXED_NOW = new Date(2027, 0, 15, 12, 0, 0);

  await t.test('1. DeckManager.create / update defaults dailyTimeBudgetMin to 0 and persists positive values', () => {
    const { DeckManager } = setupV4Env();

    const defaultDeck = DeckManager.create('Default Budget', '/tmp/default', 20, 200);
    assert.equal(defaultDeck.dailyTimeBudgetMin, 0);

    const budgetedDeck = DeckManager.create('Budgeted', '/tmp/budget', 20, 200, 35);
    assert.equal(budgetedDeck.dailyTimeBudgetMin, 35);

    DeckManager.update(budgetedDeck.id, 'Budgeted Updated', '/tmp/budget', 15, 150, 25);
    assert.equal(DeckManager.getById(budgetedDeck.id).dailyTimeBudgetMin, 25);

    DeckManager.update(budgetedDeck.id, 'Budgeted Clamped', '/tmp/budget', 15, 150, -10);
    assert.equal(DeckManager.getById(budgetedDeck.id).dailyTimeBudgetMin, 0);
  });

  await t.test('2. SessionManager.startSession respects soft budgetSec and always queues at least 1 card', () => {
    const { CardManager, SessionManager, localDateStr } = setupV4Env();
    const todayStr = localDateStr(new Date());
    const images = [];

    for (let i = 0; i < 10; i++) {
      const id = `due_${i}`;
      images.push({ id, path: `/tmp/${id}.png`, name: `${id}.png` });
      CardManager.cards.deck_v4[id] = {
        imageId: id,
        imageName: `${id}.png`,
        difficulty: 'medium',
        interval: 4,
        easeFactor: 2.0,
        dueDate: todayStr,
        lastStudyDuration: 240,
        reviewCount: 2,
        lapses: 0,
        tags: []
      };
    }

    // 10 min (600s) budget with 240s cards -> 2 cards (480s; 3rd would be 720s)
    SessionManager.startSession('deck_v4', 'review', images, 20, 200, null, 600);
    assert.equal(SessionManager.queue.length, 2, 'Soft budget caps 10 x 240s cards to 2 cards under 600s');

    // Tiny budget (1s) still queues 1 card (soft guard never deadlocks)
    SessionManager.startSession('deck_v4', 'review', images, 20, 200, null, 1);
    assert.equal(SessionManager.queue.length, 1, 'Always queues at least 1 card when pool is non-empty');

    // No budget (0) queues all 10
    SessionManager.startSession('deck_v4', 'review', images, 20, 200, null, 0);
    assert.equal(SessionManager.queue.length, 10);
  });

  await t.test('3. isRecallMode boosts medium/easy by 1.15x (capped at 180d) and leaves hard/again unchanged', () => {
    const { CardManager } = setupV4Env();

    // New cards: medium 3 -> round(3.45)=3, easy 7 -> round(8.05)=8
    const medBase = CardManager.getProjectedInterval('deck_v4', 'r_new_m', 'medium', 120, { now: FIXED_NOW, isRecallMode: false });
    const medRec = CardManager.getProjectedInterval('deck_v4', 'r_new_m', 'medium', 120, { now: FIXED_NOW, isRecallMode: true });
    assert.equal(medRec, Math.round(medBase * 1.15));

    const easyRec = CardManager.getProjectedInterval('deck_v4', 'r_new_e', 'easy', 120, { now: FIXED_NOW, isRecallMode: true });
    assert.equal(easyRec, Math.round(7 * 1.15)); // 8

    // Reviewed card: medium 10 * 2.0 = 20 -> 23; easy 10 * 2.0 * 1.3 = 26 -> 30; hard unchanged (12); again unchanged (0)
    const seed = {
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      dueDate: '2027-01-15',
      reviewCount: 3,
      lapses: 0,
      tags: []
    };
    CardManager.cards.deck_v4.rec_med = { imageId: 'rec_med', ...seed };
    CardManager.cards.deck_v4.rec_easy = { imageId: 'rec_easy', ...seed };
    CardManager.cards.deck_v4.rec_hard = { imageId: 'rec_hard', ...seed };
    CardManager.cards.deck_v4.rec_again = { imageId: 'rec_again', ...seed };

    assert.equal(CardManager.getProjectedInterval('deck_v4', 'rec_med', 'medium', 120, { now: FIXED_NOW, isRecallMode: true }), 23);
    assert.equal(CardManager.rateCard('deck_v4', 'rec_med', 'm.png', 'medium', 120, { now: FIXED_NOW, isRecallMode: true, disableFuzz: true }).interval, 23);
    assert.equal(CardManager.getProjectedInterval('deck_v4', 'rec_easy', 'easy', 120, { now: FIXED_NOW, isRecallMode: true }), 30);
    assert.equal(CardManager.rateCard('deck_v4', 'rec_hard', 'h.png', 'hard', 120, { now: FIXED_NOW, isRecallMode: true, disableFuzz: true }).interval, 12);
    assert.equal(CardManager.rateCard('deck_v4', 'rec_again', 'a.png', 'again', 120, { now: FIXED_NOW, isRecallMode: true, disableFuzz: true }).interval, 0);

    // Cap at 180d
    CardManager.cards.deck_v4.rec_cap = { imageId: 'rec_cap', ...seed, interval: 100, easeFactor: 2.2 };
    assert.equal(CardManager.getProjectedInterval('deck_v4', 'rec_cap', 'easy', 120, { now: FIXED_NOW, isRecallMode: true }), 180);
  });

  await t.test('4. FlashRecallManager.getMasteryChallenge triggers on interval >= 14 and lapses <= 2', () => {
    const { FlashRecallManager } = setupV4Env();

    const ch = FlashRecallManager.getMasteryChallenge({ imageId: 'x', interval: 14, easeFactor: 2.1, lapses: 0 });
    assert.equal(typeof ch, 'string');
    assert.ok(ch.startsWith('Mastery Challenge:'));

    assert.equal(FlashRecallManager.getMasteryChallenge({ imageId: 'x', interval: 7, easeFactor: 2.8, lapses: 0 }), null);
    assert.equal(FlashRecallManager.getMasteryChallenge({ imageId: 'x', interval: 20, easeFactor: 2.5, lapses: 3 }), null);
    assert.equal(FlashRecallManager.getMasteryChallenge(null), null);
  });
});
