/**
 * Automated end-to-end matchmaking & isolated room test suite.
 */
import { io } from 'socket.io-client';

const SERVER_URL = 'http://localhost:3001';

async function createClient(name) {
  const socket = io(SERVER_URL, {
    transports: ['websocket', 'polling'],
    forceNew: true,
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Socket connection timed out for ${name}`)), 3000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  return socket;
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTests() {
  console.log('🧪 Starting Socket.io Matchmaking & Room Isolation Test Suite...\n');
  let passed = 0;
  let total = 0;

  function assert(condition, name) {
    total++;
    if (condition) {
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${name}`);
    }
  }

  // ---------------------------------------------------------------------------
  // TEST 1: Quick Match Queue & 1v1 Pairing
  // ---------------------------------------------------------------------------
  console.log('--- TEST 1: Quick Match Global Queue & 1v1 Pairing ---');
  const clientA = await createClient('PlayerAlpha');
  const clientB = await createClient('PlayerBeta');

  let clientA_matched = null;
  let clientB_matched = null;
  let clientA_status = null;
  let countdownStepsA = [];
  let countdownStepsB = [];
  let activeStateA = null;

  clientA.on('queue_status', (data) => {
    clientA_status = data;
  });

  clientA.on('match_found', (data) => {
    clientA_matched = data;
  });

  clientB.on('match_found', (data) => {
    clientB_matched = data;
  });

  clientA.on('match_state_sync', (data) => {
    if (data.count !== undefined) countdownStepsA.push(data.count);
    if (data.state === 'match-active' || data.phase === 'playing') activeStateA = data;
  });

  clientB.on('match_state_sync', (data) => {
    if (data.count !== undefined) countdownStepsB.push(data.count);
  });

  // Player A joins queue
  clientA.emit('join_queue', { playerName: 'PlayerAlpha' });
  await sleep(200);

  assert(clientA_status && clientA_status.status === 'searching', 'Player A receives "Searching for Opponent..."');

  // Player B joins queue
  clientB.emit('join_queue', { playerName: 'PlayerBeta' });
  await sleep(400);

  assert(clientA_matched !== null, 'Player A matched successfully');
  assert(clientB_matched !== null, 'Player B matched successfully');
  assert(clientA_matched.roomId === clientB_matched.roomId, `Both players placed in same roomId: ${clientA_matched?.roomId}`);
  assert(
    (clientA_matched.role === 'host' && clientB_matched.role === 'guest') ||
    (clientA_matched.role === 'guest' && clientB_matched.role === 'host'),
    'One player is Host and the other is Guest'
  );

  // ---------------------------------------------------------------------------
  // TEST 2: Server-Authoritative Countdown & 1-Second Timer Broadcast
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 2: Server-Authoritative Countdown & 1-Second Timer Broadcast ---');

  // Wait 3.5 seconds for full countdown sequence: 3 -> 2 -> 1 -> 0 (FIGHT / match-active) + 1s timer tick
  await sleep(3500);

  assert(countdownStepsA.includes(3) && countdownStepsB.includes(3), 'Both clients received countdown: 3 from server');
  assert(countdownStepsA.includes(2) && countdownStepsB.includes(2), 'Both clients received countdown: 2 from server');
  assert(countdownStepsA.includes(1) && countdownStepsB.includes(1), 'Both clients received countdown: 1 from server');
  assert(countdownStepsA.includes(0) || activeStateA !== null, 'Clients transitioned to match-active on server countdown completion');
  assert(activeStateA && typeof activeStateA.timer === 'number', `Server broadcast authoritative round timer: ${activeStateA?.timer}s`);

  // ---------------------------------------------------------------------------
  // TEST 3: In-Room Isolated Event Broadcasting
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 3: In-Room Isolated Event Broadcasting ---');
  let receivedKnife = null;
  let receivedHit = null;

  clientB.on('knife_thrown', (data) => {
    receivedKnife = data;
  });

  clientB.on('player_hit', (data) => {
    receivedHit = data;
  });

  clientA.emit('knife_thrown', { origin: { x: 0, y: 1, z: 0 }, dir: { x: 0, y: 0, z: -1 } });
  clientA.emit('player_hit', { damage: 50, targetId: clientB.id, hitZone: 'body' });
  await sleep(300);

  assert(receivedKnife !== null, 'Player B received knife_thrown from Player A');
  assert(receivedHit !== null && receivedHit.damage === 50, 'Player B received player_hit event with 50 damage');

  // ---------------------------------------------------------------------------
  // TEST 4: Concurrent Matches Isolation
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 4: Concurrent Matches Isolation (No Cross-Talk) ---');
  const clientC = await createClient('PlayerCharlie');
  const clientD = await createClient('PlayerDelta');

  let clientC_matched = null;
  let clientD_matched = null;
  clientC.on('match_found', (data) => { clientC_matched = data; });
  clientD.on('match_found', (data) => { clientD_matched = data; });

  clientC.emit('join_queue', { playerName: 'PlayerCharlie' });
  clientD.emit('join_queue', { playerName: 'PlayerDelta' });
  await sleep(400);

  assert(clientC_matched && clientD_matched, 'Pair 2 matched successfully');
  assert(clientC_matched.roomId !== clientA_matched.roomId, `Room 2 (${clientC_matched.roomId}) is completely isolated from Room 1 (${clientA_matched.roomId})`);

  // Verify that an event in Room 2 is NOT received by Room 1
  let leakToClientB = false;
  clientB.on('knife_thrown', (data) => {
    if (data.fromRoom2) leakToClientB = true;
  });

  clientC.emit('knife_thrown', { fromRoom2: true });
  await sleep(200);

  assert(!leakToClientB, 'Room 2 knife_thrown was NOT leaked to Room 1 (Strict Room Isolation verified)');

  // ---------------------------------------------------------------------------
  // TEST 5: "Play with Friend" 4-Character Code
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 5: "Play with Friend" 4-Character Code ---');
  const friendHost = await createClient('FriendHost');
  const friendGuest = await createClient('FriendGuest');

  const testCode = 'K9X2';
  let hostCreated = null;
  let guestJoined = null;
  let hostMatchFound = null;
  let guestMatchFound = null;

  friendHost.on('match_found', (data) => { hostMatchFound = data; });
  friendGuest.on('match_found', (data) => { guestMatchFound = data; });

  friendHost.emit('create_friend_room', { roomCode: testCode, playerName: 'FriendHost' }, (res) => {
    hostCreated = res;
  });
  await sleep(200);

  assert(hostCreated && hostCreated.roomCode === testCode, `Friend room created with code ${testCode}`);

  friendGuest.emit('join_friend_room', { roomCode: testCode, playerName: 'FriendGuest' }, (res) => {
    guestJoined = res;
  });
  await sleep(400);

  assert(guestJoined && guestJoined.success, 'Friend guest successfully joined with code');
  assert(hostMatchFound && guestMatchFound, 'Both friends received match_found');
  assert(hostMatchFound.roomId === guestMatchFound.roomId, `Both friends paired in room: ${hostMatchFound?.roomId}`);

  // ---------------------------------------------------------------------------
  // TEST 6: 5-Second Seamless Bot Fallback
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 6: 5-Second Seamless Bot Fallback ---');
  const soloClient = await createClient('SoloWaitingPlayer');

  let botFallbackReceived = null;
  soloClient.on('bot_fallback', (data) => {
    botFallbackReceived = data;
  });

  console.log('  ⏳ Waiting 5.5 seconds in queue for server timeout...');
  soloClient.emit('join_queue', { playerName: 'SoloWaitingPlayer' });

  // Wait 5.5 seconds
  await sleep(5500);

  assert(botFallbackReceived !== null, 'Server instructed client to leave queue and trigger bot fallback after 5s');
  assert(botFallbackReceived && (botFallbackReceived.reason === 'timeout' || botFallbackReceived.reason === 'timeout_5s'), 'Fallback reason is "timeout"');

  // ---------------------------------------------------------------------------
  // TEST 7: Opponent Disconnect Resilience
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 7: Opponent Disconnect Resilience ---');
  let opponentDisconnectNotified = false;
  clientA.on('opponent_disconnected', () => {
    opponentDisconnectNotified = true;
  });

  clientB.disconnect();
  await sleep(300);

  assert(opponentDisconnectNotified, 'Remaining player notified of opponent disconnect to award victory');

  // ---------------------------------------------------------------------------
  // TEST 8: Draw Condition on Timer Expiry (Equal Health & Equal Scores)
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 8: Draw Condition on Timer Expiry (Equal Health & Score) ---');
  const drawHost = await createClient('DrawPlayer1');
  const drawGuest = await createClient('DrawPlayer2');

  let drawReceivedHost = null;
  let drawReceivedGuest = null;

  drawHost.on('match_over', (data) => {
    drawReceivedHost = data;
  });

  drawGuest.on('match_over', (data) => {
    drawReceivedGuest = data;
  });

  drawHost.emit('join_queue', { playerName: 'DrawPlayer1' });
  drawGuest.emit('join_queue', { playerName: 'DrawPlayer2' });
  await sleep(400);

  // Wait for countdown sequence to transition into match-active
  await sleep(3500);

  // Trigger timer reaching 0 via debug event with both players at 100 HP and 0-0 score
  drawHost.emit('debug_set_timer', { timer: 1 });
  await sleep(1500);

  // ---------------------------------------------------------------------------
  // TEST 9: Server-Authoritative Damage, Health Sync & Hit Cooldown
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 9: Server-Authoritative Damage, Health Sync & Hit Cooldown ---');
  const combatHost = await createClient('CombatHost');
  const combatGuest = await createClient('CombatGuest');

  let hostHealthUpdates = [];
  let guestHealthUpdates = [];
  let roundWonEvent = null;

  combatHost.on('health_update', (d) => hostHealthUpdates.push(d));
  combatGuest.on('health_update', (d) => guestHealthUpdates.push(d));
  combatHost.on('round_win', (d) => { roundWonEvent = d; });
  combatGuest.on('round_win', (d) => { roundWonEvent = d; });

  combatHost.emit('join_queue', { playerName: 'CombatHost' });
  combatGuest.emit('join_queue', { playerName: 'CombatGuest' });
  await sleep(400);

  // Wait for countdown sequence
  await sleep(3500);

  // 1. Host hits guest with 40 damage
  combatHost.emit('player_hit', { damage: 40, targetRole: 'guest', hitZone: 'body' });
  await sleep(100);

  // 2. Immediate second hit within cooldown window (< 180ms) should be dropped
  combatHost.emit('player_hit', { damage: 40, targetRole: 'guest', hitZone: 'body' });
  await sleep(250);

  assert(hostHealthUpdates.length >= 1, 'Host received health_update event');
  assert(guestHealthUpdates.length >= 1, 'Guest received health_update event');
  const lastUpdate = guestHealthUpdates[guestHealthUpdates.length - 1];
  assert(lastUpdate && lastUpdate.health === 60, `Authoritative health correctly deducted (100 -> 60 HP, got: ${lastUpdate?.health})`);
  assert(guestHealthUpdates.length === 2, `Hit cooldown successfully prevented duplicate collision trigger (received exactly 1 damage update + 1 init reset)`);

  // 3. Fatal hit (60 damage -> 0 HP)
  combatHost.emit('player-hit', { damage: 60, targetRole: 'guest', hitZone: 'head' });
  await sleep(250);

  assert(roundWonEvent !== null, 'Fatal hit (0 HP) triggered round_win event');
  assert(roundWonEvent && roundWonEvent.winnerRole === 'host', 'Round win correctly awarded to attacker (host)');

  // Cleanup
  clientA.disconnect();
  clientC.disconnect();
  clientD.disconnect();
  friendHost.disconnect();
  friendGuest.disconnect();
  soloClient.disconnect();
  drawHost.disconnect();
  drawGuest.disconnect();
  combatHost.disconnect();
  combatGuest.disconnect();

  console.log(`\n=======================================================`);
  console.log(`🏁 Test Summary: ${passed}/${total} passed (${Math.round((passed / total) * 100)}%)`);
  console.log(`=======================================================\n`);

  if (passed === total) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
