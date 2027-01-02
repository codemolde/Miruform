const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { loadFrontendCode } = require('./helpers/load-frontend.js');
const appJsCode = loadFrontendCode();

function setupSrsEnvironment() {
  const mockStorageData = {
    decks: [{ id: 'deck_srs', name: 'SRS Testing Deck', folderPath: '/test/srs' }],
    cards: { deck_srs: {} },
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
    navigator: { userAgent: 'test-srs' },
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
    appJsCode + '\n;({ localDateStr, ReviewHistory, CardManager, DeckManager, Storage })',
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

  return {
    ...exported,
    mockStorageData
  };
}

test('Spaced Repetition (SRS) Algorithm & Interval Verification', async (t) => {
  await t.test('1. rateCard across again / hard / medium / easy for new cards', () => {
    const { CardManager } = setupSrsEnvironment();

    // New card: Again
    const cardAgain = CardManager.rateCard('deck_srs', 'img_new_again', 'img_new_again.png', 'again', 60);
    assert.equal(cardAgain.interval, 0, 'New card again resets interval to 0');
    assert.equal(cardAgain.lapses, 1, 'New card again records 1 lapse');
    assert.equal(cardAgain.consecutiveSuccesses, 0);
    assert.equal(cardAgain.reviewCount, 1);

    // New card: Hard
    const cardHard = CardManager.rateCard('deck_srs', 'img_new_hard', 'img_new_hard.png', 'hard', 60);
    assert.equal(cardHard.interval, 1, 'New card hard sets interval to 1');
    assert.equal(cardHard.easeFactor, 1.5, 'New card hard sets initial ease to 1.5');
    assert.equal(cardHard.consecutiveSuccesses, 0);
    assert.equal(cardHard.reviewCount, 1);

    // New card: Medium (Good)
    const cardMed = CardManager.rateCard('deck_srs', 'img_new_med', 'img_new_med.png', 'medium', 60);
    assert.equal(cardMed.interval, 3, 'New card medium sets interval to 3');
    assert.equal(cardMed.easeFactor, 2.0, 'New card medium sets initial ease to 2.0');
    assert.equal(cardMed.consecutiveSuccesses, 1);
    assert.equal(cardMed.reviewCount, 1);

    // New card: Easy (standard duration without category fast-pass)
    const cardEasy = CardManager.rateCard('deck_srs', 'img_new_easy', 'img_new_easy.png', 'easy', 60);
    assert.equal(cardEasy.interval, 7, 'New card easy with 60s sets interval to 7');
    assert.equal(cardEasy.easeFactor, 2.3, 'New card easy sets initial ease to 2.3');
    assert.equal(cardEasy.consecutiveSuccesses, 1);
    assert.equal(cardEasy.reviewCount, 1);
  });

  await t.test('2. rateCard across again / hard / medium / easy for review cards', () => {
    const { CardManager } = setupSrsEnvironment();

    // Seed existing review card with interval 10 and ease 2.2
    CardManager.cards['deck_srs']['img_rev'] = {
      imageId: 'img_rev',
      imageName: 'img_rev.png',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.2,
      consecutiveSuccesses: 3,
      reviewCount: 3,
      lapses: 0
    };

    // Review card: Hard -> V4 grows gently instead of halving: max(prevInterval, round(10 * 1.15)) = 12
    const hardResult = CardManager.rateCard('deck_srs', 'img_rev', 'img_rev.png', 'hard', 60, { disableFuzz: true });
    assert.equal(hardResult.interval, 12, 'Hard gently scales interval from 10 to 12');
    assert.equal(hardResult.easeFactor, 2.05, 'Hard drops ease by 0.15 (2.2 - 0.15 = 2.05)');
    assert.equal(hardResult.consecutiveSuccesses, 0, 'Hard resets consecutive successes to 0');
    assert.equal(hardResult.reviewCount, 4);

    // Hard on interval 12 -> max(12, round(12 * 1.15)) = 14
    const hardResult2 = CardManager.rateCard('deck_srs', 'img_rev', 'img_rev.png', 'hard', 60, { disableFuzz: true });
    assert.equal(hardResult2.interval, 14, 'Hard gently scales interval from 12 to 14');

    // Hard on interval 1 -> Math.max(1, Math.round(1 * 1.15)) = 1
    hardResult2.interval = 1;
    const hardResult3 = CardManager.rateCard('deck_srs', 'img_rev', 'img_rev.png', 'hard', 60, { disableFuzz: true });
    assert.equal(hardResult3.interval, 1, 'Hard never drops interval below 1');

    // Review card: Medium -> expands interval by easeFactor
    CardManager.cards['deck_srs']['img_rev2'] = {
      imageId: 'img_rev2',
      imageName: 'img_rev2.png',
      difficulty: 'medium',
      interval: 6,
      easeFactor: 2.0,
      consecutiveSuccesses: 1,
      reviewCount: 2
    };
    const medResult = CardManager.rateCard('deck_srs', 'img_rev2', 'img_rev2.png', 'medium', 60, { disableFuzz: true });
    assert.equal(medResult.interval, 12, 'Medium scales interval: Math.round(6 * 2.0) = 12');
    assert.equal(medResult.consecutiveSuccesses, 2);

    // Review card: Again -> resets interval to 0, increments lapses, preserves preLapseInterval
    const againResult = CardManager.rateCard('deck_srs', 'img_rev2', 'img_rev2.png', 'again', 60, { disableFuzz: true });
    assert.equal(againResult.interval, 0, 'Again resets interval to 0');
    assert.equal(againResult.preLapseInterval, 12, 'Again preserves preLapseInterval for relearning savings');
    assert.equal(againResult.lapses, 1, 'Again increments lapses');
    assert.equal(againResult.consecutiveSuccesses, 0, 'Again resets consecutive successes');

    // Review card: Easy -> scales interval by easeFactor * 1.3
    CardManager.cards['deck_srs']['img_rev3'] = {
      imageId: 'img_rev3',
      imageName: 'img_rev3.png',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      consecutiveSuccesses: 2,
      reviewCount: 3
    };
    const easyResult = CardManager.rateCard('deck_srs', 'img_rev3', 'img_rev3.png', 'easy', 60, { disableFuzz: true });
    // 10 * 2.0 * 1.3 = 26
    assert.equal(easyResult.interval, 26, 'Easy scales interval by prevEase * 1.3');
    assert.equal(easyResult.easeFactor, 2.1, 'Easy adds 0.10 to easeFactor');
  });

  await t.test('3. Repeated Good (medium) converges toward 2.3 target ease from below and from above', () => {
    const { CardManager } = setupSrsEnvironment();

    // A. Start from low ease 1.4: verify it converges up to 2.3
    CardManager.cards['deck_srs']['card_low'] = {
      imageId: 'card_low',
      imageName: 'card_low.png',
      difficulty: 'medium',
      interval: 2,
      easeFactor: 1.4,
      consecutiveSuccesses: 1,
      reviewCount: 2
    };

    let prevEase = 1.4;
    for (let i = 0; i < 40; i++) {
      const res = CardManager.rateCard('deck_srs', 'card_low', 'card_low.png', 'medium', 60, { disableFuzz: true });
      assert.ok(res.easeFactor >= prevEase, `Ease factor should monotonically increase (was ${prevEase}, now ${res.easeFactor})`);
      assert.ok(res.easeFactor <= 2.3, `Ease factor should not overshoot 2.3 (now ${res.easeFactor})`);
      prevEase = res.easeFactor;
    }
    assert.equal(prevEase, 2.3, 'Repeated Good starting from 1.4 successfully converged to 2.3');

    // B. Start from high ease 2.8: verify it converges down to 2.3
    CardManager.cards['deck_srs']['card_high'] = {
      imageId: 'card_high',
      imageName: 'card_high.png',
      difficulty: 'medium',
      interval: 2,
      easeFactor: 2.8,
      consecutiveSuccesses: 1,
      reviewCount: 2
    };

    prevEase = 2.8;
    for (let i = 0; i < 40; i++) {
      const res = CardManager.rateCard('deck_srs', 'card_high', 'card_high.png', 'medium', 60, { disableFuzz: true });
      assert.ok(res.easeFactor <= prevEase, `Ease factor should monotonically decrease (was ${prevEase}, now ${res.easeFactor})`);
      assert.ok(res.easeFactor >= 2.3, `Ease factor should not undershoot 2.3 (now ${res.easeFactor})`);
      prevEase = res.easeFactor;
    }
    assert.equal(prevEase, 2.3, 'Repeated Good starting from 2.8 successfully converged to 2.3');
  });

  await t.test('4. Floor 1.4 and Ceiling 2.8 strict bounds', () => {
    const { CardManager } = setupSrsEnvironment();

    // Repeated Again ratings cannot drive ease below 1.4
    CardManager.cards['deck_srs']['card_floor'] = {
      imageId: 'card_floor',
      imageName: 'card_floor.png',
      difficulty: 'again',
      interval: 1,
      easeFactor: 1.5,
      consecutiveSuccesses: 0,
      reviewCount: 2
    };

    for (let i = 0; i < 10; i++) {
      const res = CardManager.rateCard('deck_srs', 'card_floor', 'card_floor.png', 'again', 60, { disableFuzz: true });
      assert.ok(res.easeFactor >= 1.4, `Ease factor ${res.easeFactor} must not drop below 1.4 floor`);
    }
    assert.equal(CardManager.cards['deck_srs']['card_floor'].easeFactor, 1.4, 'Capped exactly at 1.4 floor');

    // Repeated Hard ratings also cannot drive ease below 1.4
    for (let i = 0; i < 5; i++) {
      const res = CardManager.rateCard('deck_srs', 'card_floor', 'card_floor.png', 'hard', 60, { disableFuzz: true });
      assert.equal(res.easeFactor, 1.4, 'Hard also respects 1.4 floor');
    }

    // Repeated Easy ratings cannot push ease above 2.8
    CardManager.cards['deck_srs']['card_ceiling'] = {
      imageId: 'card_ceiling',
      imageName: 'card_ceiling.png',
      difficulty: 'easy',
      interval: 10,
      easeFactor: 2.65,
      consecutiveSuccesses: 2,
      reviewCount: 5
    };

    for (let i = 0; i < 10; i++) {
      const res = CardManager.rateCard('deck_srs', 'card_ceiling', 'card_ceiling.png', 'easy', 60, { disableFuzz: true });
      assert.ok(res.easeFactor <= 2.8, `Ease factor ${res.easeFactor} must not exceed 2.8 ceiling`);
    }
    assert.equal(CardManager.cards['deck_srs']['card_ceiling'].easeFactor, 2.8, 'Capped exactly at 2.8 ceiling');
  });

  await t.test('5. Category-relative fast-pass guard replaces hardcoded <= 45s cap', () => {
    const { CardManager } = setupSrsEnvironment();

    // Without >= 5 baseline samples, a 30s Easy rating is neutral and receives the full 7-day interval
    const uncalibratedEasy = CardManager.rateCard('deck_srs', 'new_short_card', 'new_short_card.png', 'easy', 30, { disableFuzz: true });
    assert.equal(uncalibratedEasy.interval, 7, 'New card with 30s timer gets full 7 days when no category baseline exists');

    // Seed 5 #hands cards at ~240s median so 60s has timeRatio = 0.25 (< 0.5)
    for (let i = 0; i < 5; i++) {
      CardManager.cards['deck_srs'][`hands_${i}`] = {
        imageId: `hands_${i}`,
        imageName: `hands_${i}.png`,
        difficulty: 'medium',
        interval: 6,
        easeFactor: 2.0,
        consecutiveSuccesses: 1,
        reviewCount: 2,
        lastStudyDuration: 240,
        tags: ['hands']
      };
    }

    // A. Review 0 (new #hands card): Easy in 60s (timeRatio 0.25) caps interval at 5 days
    CardManager.cards['deck_srs']['new_fast_hands'] = { tags: ['hands'] };
    const newFastHands = CardManager.rateCard('deck_srs', 'new_fast_hands', 'new_fast_hands.png', 'easy', 60, { disableFuzz: true });
    assert.equal(newFastHands.interval, 5, 'New card fast-pass (timeRatio < 0.5) caps Easy at 5 days');

    // B. Review 1 (prevReviews = 1 < 2): Easy uses 1.15x multiplier instead of 1.3x
    CardManager.cards['deck_srs']['rev1_card'] = {
      imageId: 'rev1_card',
      imageName: 'rev1_card.png',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      consecutiveSuccesses: 1,
      reviewCount: 1,
      tags: ['hands']
    };
    const rev1Fast = CardManager.rateCard('deck_srs', 'rev1_card', 'rev1_card.png', 'easy', 60, { disableFuzz: true });
    assert.equal(rev1Fast.interval, 23, 'Review 1 fast-pass uses 1.15x Easy multiplier (10 * 2.0 * 1.15 = 23)');

    // C. Review 2 (prevReviews = 2): NOT dampened even when timeRatio < 0.5
    CardManager.cards['deck_srs']['rev2_card'] = {
      imageId: 'rev2_card',
      imageName: 'rev2_card.png',
      difficulty: 'medium',
      interval: 10,
      easeFactor: 2.0,
      consecutiveSuccesses: 2,
      reviewCount: 2,
      tags: ['hands']
    };
    const rev2Fast = CardManager.rateCard('deck_srs', 'rev2_card', 'rev2_card.png', 'easy', 60, { disableFuzz: true });
    assert.equal(rev2Fast.interval, 26, 'Review 2 receives full 1.3x Easy multiplier (10 * 2.0 * 1.3 = 26)');
  });
});
