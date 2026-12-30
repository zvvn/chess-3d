import { FideChessGame } from './engine.js';
import type { MoveInput } from './types.js';

export type PuzzleTheme =
  | 'mateIn1'
  | 'mateIn2'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'backRank'
  | 'discoveredAttack'
  | 'deflection'
  | 'sacrifice'
  | 'promotion'
  | 'endgame';

export const PUZZLE_THEMES: readonly { id: PuzzleTheme; label: string }[] = [
  { id: 'mateIn1', label: 'Mate in 1' },
  { id: 'mateIn2', label: 'Mate in 2' },
  { id: 'fork', label: 'Fork' },
  { id: 'pin', label: 'Pin' },
  { id: 'skewer', label: 'Skewer' },
  { id: 'backRank', label: 'Back-Rank' },
  { id: 'discoveredAttack', label: 'Discovered Attack' },
  { id: 'deflection', label: 'Deflection' },
  { id: 'sacrifice', label: 'Sacrifice' },
  { id: 'promotion', label: 'Promotion' },
  { id: 'endgame', label: 'Endgame' },
];

export interface ChessPuzzle {
  id: string;
  title: string;
  rating: number;
  themes: PuzzleTheme[];
  fen: string;
  setupMove: MoveInput;
  solution: MoveInput[];
  hintText: string;
}

export const TACTICS_PUZZLES: readonly ChessPuzzle[] = [
  // =========================================================================
  // MATE IN 1 (Ratings 800 - 1080)
  // =========================================================================
  {
    id: 'puz-001',
    title: 'Corridor Back-Rank Mate',
    rating: 800,
    themes: ['mateIn1', 'backRank'],
    fen: '2r3k1/p4ppp/8/8/8/8/1P3PPP/4R1K1 b - - 0 1',
    setupMove: { from: 'c8', to: 'c2' },
    solution: [{ from: 'e1', to: 'e8' }],
    hintText: 'Black abandoned the eighth rank to attack b2. Strike along the open e-file!',
  },
  {
    id: 'puz-002',
    title: 'Long-Diagonal Kiss of Death',
    rating: 820,
    themes: ['mateIn1'],
    fen: 'r2q1rk1/pp3ppp/2pp1n2/8/2P3Q1/1P6/PB3PPP/3R2K1 b - - 0 1',
    setupMove: { from: 'f6', to: 'e4' },
    solution: [{ from: 'g4', to: 'g7' }],
    hintText: 'Moving the knight unblocked the dark-squared bishop on b2. Finish on g7!',
  },
  {
    id: 'puz-003',
    title: 'Arabian Corner Mate',
    rating: 850,
    themes: ['mateIn1'],
    fen: '3q2k1/pp3ppp/8/8/Q6R/2PP1n2/PP2r3/7K w - - 0 1',
    setupMove: { from: 'h4', to: 'f4' },
    solution: [{ from: 'e2', to: 'h2' }],
    hintText: 'Your knight on f3 guards both g1 and h2. Coordinate with the rook for Arabian mate!',
  },
  {
    id: 'puz-004',
    title: 'Smothered Knight Leap',
    rating: 900,
    themes: ['mateIn1'],
    fen: '4q1rk/pp4pp/8/4N3/8/3Q4/PP3PPP/6K1 b - - 0 1',
    setupMove: { from: 'e8', to: 'a4' },
    solution: [{ from: 'e5', to: 'f7' }],
    hintText: 'Black’s king is completely boxed in by its own pieces. Deliver a knight check!',
  },
  {
    id: 'puz-005',
    title: 'Back-Rank Punishment',
    rating: 940,
    themes: ['mateIn1', 'backRank'],
    fen: '4r1k1/p1q2ppp/1p6/8/8/1B6/P2Q1PPP/6K1 w - - 0 1',
    setupMove: { from: 'd2', to: 'f4' },
    solution: [{ from: 'e8', to: 'e1' }],
    hintText: 'White’s queen left the first rank undefended while chasing f7. Drop your rook in!',
  },
  {
    id: 'puz-006',
    title: 'Pinned Pawn Mate',
    rating: 980,
    themes: ['mateIn1', 'pin'],
    fen: 'r5rk/ppq2ppp/2p5/4N3/8/8/PPPQ1PP1/6KR b - - 0 1',
    setupMove: { from: 'f7', to: 'f6' },
    solution: [{ from: 'e5', to: 'g6' }],
    hintText: 'The h7 pawn is pinned to the king by your h1 rook—g6 is completely undefended!',
  },
  {
    id: 'puz-007',
    title: 'Knight Underpromotion Checkmate',
    rating: 1040,
    themes: ['mateIn1', 'promotion', 'endgame'],
    fen: 'rb6/kpP2ppp/p7/5q2/8/8/5PPP/1R5K b - - 0 1',
    setupMove: { from: 'f5', to: 'f2' },
    solution: [{ from: 'c7', to: 'c8', promotion: 'n' }],
    hintText: 'Promoting to a queen does not even give check. Choose the piece that delivers mate!',
  },
  {
    id: 'puz-008',
    title: 'Double-Check Discovery Mate',
    rating: 1080,
    themes: ['mateIn1', 'discoveredAttack'],
    fen: '3rkb1r/pp3ppp/2P1B3/1q6/8/8/PP3PPP/4R1K1 b - - 0 1',
    setupMove: { from: 'b5', to: 'b2' },
    solution: [{ from: 'e6', to: 'd7' }],
    hintText: 'Unleash a double check with your bishop and e1 rook onto a square guarded by your c6 pawn.',
  },

  // =========================================================================
  // MATE IN 2 (Ratings 1120 - 1700)
  // =========================================================================
  {
    id: 'puz-009',
    title: 'Queen Sacrifice on the Back Rank',
    rating: 1120,
    themes: ['mateIn2', 'backRank', 'sacrifice'],
    fen: 'r5k1/ppq2ppp/8/8/3Q4/8/PPP2PPP/3R2K1 b - - 0 1',
    setupMove: { from: 'c7', to: 'c2' },
    solution: [
      { from: 'd4', to: 'd8' },
      { from: 'a8', to: 'd8' },
      { from: 'd1', to: 'd8' },
    ],
    hintText: 'Only the a8 rook defends d8. Sacrifice your queen to clear the path for your rook!',
  },
  {
    id: 'puz-010',
    title: 'Anastasia’s Mate',
    rating: 1200,
    themes: ['mateIn2', 'sacrifice'],
    fen: 'r4rk1/pp1nNppp/1qp5/7Q/8/4R3/PPP2PPP/6K1 b - - 0 1',
    setupMove: { from: 'g8', to: 'h8' },
    solution: [
      { from: 'h5', to: 'h7' },
      { from: 'h8', to: 'h7' },
      { from: 'e3', to: 'h3' },
    ],
    hintText: 'Your e7 knight seals g8 and g6. Sacrifice the queen on h7 to open the h-file for the rook!',
  },
  {
    id: 'puz-011',
    title: 'Philidor’s Smothered Finish',
    rating: 1260,
    themes: ['mateIn2', 'sacrifice'],
    fen: '6k1/pp3ppp/1q6/3Q4/8/7n/PR2P1PP/5RK1 w - - 0 1',
    setupMove: { from: 'g1', to: 'h1' },
    solution: [
      { from: 'b6', to: 'g1' },
      { from: 'f1', to: 'g1' },
      { from: 'h3', to: 'f2' },
    ],
    hintText: 'Force White’s rook onto g1 with a queen sacrifice so the knight can smother the king!',
  },
  {
    id: 'puz-012',
    title: 'Boden’s Crisscross Mate',
    rating: 1340,
    themes: ['mateIn2', 'sacrifice'],
    fen: '2kr3r/pp1n1ppp/2n1p3/3q4/Q4B2/8/PPP2PPP/4RBK1 b - - 0 1',
    setupMove: { from: 'd5', to: 'g5' },
    solution: [
      { from: 'a4', to: 'c6' },
      { from: 'b7', to: 'c6' },
      { from: 'f1', to: 'a6' },
    ],
    hintText: 'Blast open the a6-c8 diagonal with a queen sacrifice so your two bishops crisscross for mate!',
  },
  {
    id: 'puz-013',
    title: 'Morphy’s Opera Mate',
    rating: 1420,
    themes: ['mateIn2', 'deflection', 'sacrifice'],
    fen: '4kb1r/p2n1ppp/2p2q2/6B1/8/1Q6/PPP2PPP/2KR4 b - - 0 1',
    setupMove: { from: 'f6', to: 'e6' },
    solution: [
      { from: 'b3', to: 'b8' },
      { from: 'd7', to: 'b8' },
      { from: 'd1', to: 'd8' },
    ],
    hintText: 'Deflect the d7 knight off the d-file with a classic queen sacrifice on b8!',
  },
  {
    id: 'puz-014',
    title: 'Queen Sacrifice Into Pinned Mate',
    rating: 1660,
    themes: ['mateIn2', 'pin', 'sacrifice'],
    fen: 'r1b2kr1/pp1p1pp1/2p2q1p/4N2Q/8/8/PPP3PP/4RRK1 b - - 0 1',
    setupMove: { from: 'd7', to: 'd6' },
    solution: [
      { from: 'h5', to: 'f7' },
      { from: 'f6', to: 'f7' },
      { from: 'e5', to: 'g6' },
    ],
    hintText: 'Lure Black’s queen onto f7 where your f1 rook pins it to the king, then deliver mate with the knight!',
  },
  {
    id: 'puz-015',
    title: 'Battery Double-Check Mate',
    rating: 1520,
    themes: ['mateIn2', 'discoveredAttack'],
    fen: 'r2q1rk1/pp3ppp/2p1n3/8/5PR1/8/PBPP3P/6RK b - - 0 1',
    setupMove: { from: 'e6', to: 'f4' },
    solution: [
      { from: 'g4', to: 'g7' },
      { from: 'g8', to: 'h8' },
      { from: 'g7', to: 'g8' },
    ],
    hintText: 'Drive the king into the corner on g7, then unleash a double-check discovered mate with the b2 bishop!',
  },
  {
    id: 'puz-016',
    title: 'Queen Sacrifice Into Queening Mate',
    rating: 1700,
    themes: ['mateIn2', 'promotion', 'sacrifice', 'endgame'],
    fen: 'r5k1/pp2P2p/7q/8/1B6/8/PP4PP/5QK1 b - - 0 1',
    setupMove: { from: 'h6', to: 'a6' },
    solution: [
      { from: 'f1', to: 'f8' },
      { from: 'a8', to: 'f8' },
      { from: 'e7', to: 'f8', promotion: 'q' },
    ],
    hintText: 'Lure the a8 rook onto f8 with a queen sacrifice, then promote—uncovering your b4 bishop for mate!',
  },

  // =========================================================================
  // BACK-RANK TACTICS (Ratings 1160 - 1580)
  // =========================================================================
  {
    id: 'puz-017',
    title: 'Back-Rank Queen Decoy',
    rating: 1160,
    themes: ['mateIn2', 'backRank', 'sacrifice'],
    fen: '4r1k1/pp3ppp/4q3/8/8/Q7/PP3PPP/R1R3K1 w - - 0 1',
    setupMove: { from: 'c1', to: 'c7' },
    solution: [
      { from: 'e6', to: 'e1' },
      { from: 'a1', to: 'e1' },
      { from: 'e8', to: 'e1' },
    ],
    hintText: 'White’s rook deserted the back rank. Sacrifice the queen on e1 to strip the lone defender!',
  },
  {
    id: 'puz-018',
    title: 'Back-Rank Queen Deflection',
    rating: 1380,
    themes: ['backRank', 'deflection'],
    fen: '4r1k1/pp3ppp/2q2n2/3P4/3Q4/7P/PP3PP1/4R1K1 b - - 0 1',
    setupMove: { from: 'f6', to: 'd5' },
    solution: [
      { from: 'e1', to: 'e8' },
      { from: 'c6', to: 'e8' },
      { from: 'd4', to: 'd5' },
    ],
    hintText: 'Black’s queen is overloaded guarding both d5 and the e8 back rank. Trade on e8 first!',
  },
  {
    id: 'puz-019',
    title: 'Overloaded Queen on the First Rank',
    rating: 1580,
    themes: ['backRank', 'deflection'],
    fen: '4r1k1/pp3p1p/3q2p1/8/3p4/4B3/PP1Q1PPP/4R1K1 w - - 0 1',
    setupMove: { from: 'e3', to: 'd4' },
    solution: [
      { from: 'e8', to: 'e1' },
      { from: 'd2', to: 'e1' },
      { from: 'd6', to: 'd4' },
    ],
    hintText: 'Capturing on d4 opened the e-file and left White’s queen defending both e1 and d4.',
  },

  // =========================================================================
  // FORKS (Ratings 860 - 1600)
  // =========================================================================
  {
    id: 'puz-020',
    title: 'Royal Knight Fork on f7',
    rating: 860,
    themes: ['fork'],
    fen: 'r2q3k/pp3ppp/8/4N3/8/8/PP3PPP/4R1K1 b - - 0 1',
    setupMove: { from: 'f7', to: 'f6' },
    solution: [
      { from: 'e5', to: 'f7' },
      { from: 'h8', to: 'g8' },
      { from: 'f7', to: 'd8' },
    ],
    hintText: 'Pushing f6 weakened f7. Jump your knight in to fork Black’s king and queen!',
  },
  {
    id: 'puz-021',
    title: 'Corner Royal Fork',
    rating: 920,
    themes: ['fork'],
    fen: '3r2k1/pp3ppp/2p5/8/6n1/8/PPP3PP/2RQ2K1 w - - 0 1',
    setupMove: { from: 'g1', to: 'h1' },
    solution: [
      { from: 'g4', to: 'f2' },
      { from: 'h1', to: 'g1' },
      { from: 'f2', to: 'd1' },
    ],
    hintText: 'White’s king stepped straight into a knight fork on f2 attacking both king and queen.',
  },
  {
    id: 'puz-022',
    title: 'Central Pawn Fork',
    rating: 1000,
    themes: ['fork'],
    fen: 'r1bq1rk1/ppp2ppp/2n5/8/3P1B2/2N5/PPP2PPP/R2Q1RK1 b - - 0 1',
    setupMove: { from: 'c8', to: 'e6' },
    solution: [
      { from: 'd4', to: 'd5' },
      { from: 'e6', to: 'd7' },
      { from: 'd5', to: 'c6' },
    ],
    hintText: 'Both of Black’s minor pieces sit on the sixth rank with a hole between them. Advance the d-pawn!',
  },
  {
    id: 'puz-023',
    title: 'Queen Diagonal-Rook Fork',
    rating: 1140,
    themes: ['fork'],
    fen: 'r3k2r/p1pq1ppp/2np4/8/8/2NQ4/PP3PPP/R4RK1 b kq - 0 1',
    setupMove: { from: 'c6', to: 'b4' },
    solution: [
      { from: 'd3', to: 'e4' },
      { from: 'd7', to: 'e7' },
      { from: 'e4', to: 'a8' },
    ],
    hintText: 'Black’s knight jumped to b4 attacking your queen, leaving the a8-h1 diagonal open. Check on e4 to fork king and rook!',
  },
  {
    id: 'puz-024',
    title: 'Back-Rank Decoy Into Royal Fork',
    rating: 1540,
    themes: ['fork', 'sacrifice', 'backRank'],
    fen: '2r4k/pp4pp/5q2/4N3/8/7P/PPP2PP1/3R2K1 b - - 0 1',
    setupMove: { from: 'c8', to: 'c2' },
    solution: [
      { from: 'd1', to: 'd8' },
      { from: 'f6', to: 'd8' },
      { from: 'e5', to: 'f7' },
      { from: 'h8', to: 'g8' },
      { from: 'f7', to: 'd8' },
    ],
    hintText: 'Sacrifice the rook on d8 to lure Black’s queen onto a royal knight fork square!',
  },
  {
    id: 'puz-025',
    title: 'King Attraction Into Knight Fork',
    rating: 1600,
    themes: ['fork', 'sacrifice'],
    fen: '6k1/ppq2ppp/2p3r1/7n/8/2P5/PB1Q1PPP/1R4K1 w - - 0 1',
    setupMove: { from: 'd2', to: 'd3' },
    solution: [
      { from: 'g6', to: 'g2' },
      { from: 'g1', to: 'g2' },
      { from: 'h5', to: 'f4' },
      { from: 'g2', to: 'g1' },
      { from: 'f4', to: 'd3' },
    ],
    hintText: 'White’s queen left g2 undefended. Sacrifice the rook on g2 to drag the king into a knight fork!',
  },

  // =========================================================================
  // PINS (Ratings 1040 - 1740)
  // =========================================================================
  {
    id: 'puz-026',
    title: 'Open-File Queen Pin',
    rating: 1040,
    themes: ['pin'],
    fen: 'rn2k2r/pp4pp/2p5/2q1Pp2/8/2N5/PPP2PPP/R2Q1RK1 b kq - 0 1',
    setupMove: { from: 'c5', to: 'e5' },
    solution: [
      { from: 'f1', to: 'e1' },
      { from: 'e5', to: 'e1' },
      { from: 'd1', to: 'e1' },
    ],
    hintText: 'Black’s queen greedily snatched e5 right in front of its uncastled king. Pin it along the e-file!',
  },
  {
    id: 'puz-027',
    title: 'Diagonal Queen Pin',
    rating: 1150,
    themes: ['pin'],
    fen: 'r2q1bk1/p5pp/1pp5/8/8/2N5/PP2QpPP/R5K1 w - - 0 1',
    setupMove: { from: 'e2', to: 'f2' },
    solution: [
      { from: 'f8', to: 'c5' },
      { from: 'f2', to: 'c5' },
      { from: 'b6', to: 'c5' },
    ],
    hintText: 'White recaptured on f2 with the queen instead of the king. Pin the queen to g1 with your bishop!',
  },
  {
    id: 'puz-028',
    title: 'Pile Up on the Pinned Knight',
    rating: 1280,
    themes: ['pin'],
    fen: 'r2qkn1r/ppp2ppp/3p4/8/3P4/2N5/PPP2PPP/R2QR1K1 b kq - 0 1',
    setupMove: { from: 'f8', to: 'e6' },
    solution: [
      { from: 'd4', to: 'd5' },
      { from: 'e8', to: 'g8' },
      { from: 'd5', to: 'e6' },
    ],
    hintText: 'Black’s knight on e6 is pinned to the king. Attack the pinned piece with a pawn!',
  },
  {
    id: 'puz-029',
    title: 'Illusory Pawn Defender',
    rating: 1460,
    themes: ['pin'],
    fen: 'r3k2r/pppq1ppp/4pn2/3P4/8/8/PPPQ1PPP/3RR1K1 b kq - 0 1',
    setupMove: { from: 'f6', to: 'd5' },
    solution: [
      { from: 'd2', to: 'd5' },
      { from: 'd7', to: 'd5' },
      { from: 'd1', to: 'd5' },
    ],
    hintText: 'Black’s e6 pawn is pinned to the king by your e1 rook, so d5 is only defended once!',
  },
  {
    id: 'puz-030',
    title: 'Hidden Diagonal Pin Capture',
    rating: 1740,
    themes: ['pin'],
    fen: '6k1/pp3pp1/1qp3rp/2b5/8/6B1/PPPQ1PPP/4R1K1 w - - 0 1',
    setupMove: { from: 'h2', to: 'h3' },
    solution: [{ from: 'g6', to: 'g3' }],
    hintText: 'Pushing h3 left the g3 bishop defended only by the f2 pawn—which is pinned to g1 by your c5 bishop!',
  },

  // =========================================================================
  // SKEWERS (Ratings 1060 - 1640)
  // =========================================================================
  {
    id: 'puz-031',
    title: 'Eighth-Rank Rook Skewer',
    rating: 1060,
    themes: ['skewer', 'endgame'],
    fen: '5k2/1p3pp1/2p1p3/7r/8/2P2PP1/1P4KP/R7 b - - 0 1',
    setupMove: { from: 'h5', to: 'h8' },
    solution: [
      { from: 'a1', to: 'a8' },
      { from: 'f8', to: 'e7' },
      { from: 'a8', to: 'h8' },
    ],
    hintText: 'Black’s rook lined up behind its king on the eighth rank. Deliver check on a8 to skewer both!',
  },
  {
    id: 'puz-032',
    title: 'Endgame Diagonal Bishop Skewer',
    rating: 1160,
    themes: ['skewer', 'endgame'],
    fen: '5r2/pp3ppp/3Pk3/8/8/1P6/P4PPP/2B2RK1 b - - 0 1',
    setupMove: { from: 'e6', to: 'd6' },
    solution: [
      { from: 'c1', to: 'a3' },
      { from: 'd6', to: 'e6' },
      { from: 'a3', to: 'f8' },
    ],
    hintText: 'Black’s king captured on d6 right along the a3-f8 diagonal. Skewer king and rook!',
  },
  {
    id: 'puz-033',
    title: 'Long-Diagonal Queen Skewer',
    rating: 1240,
    themes: ['skewer'],
    fen: '6k1/pR3pp1/7p/8/Q7/6P1/P4PKP/4q3 w - - 0 1',
    setupMove: { from: 'g2', to: 'f3' },
    solution: [
      { from: 'e1', to: 'h1' },
      { from: 'f3', to: 'e3' },
      { from: 'h1', to: 'b7' },
    ],
    hintText: 'White’s king stepped onto the h1-a8 diagonal directly in front of the loose b7 rook.',
  },
  {
    id: 'puz-034',
    title: 'Queen-Rook Diagonal Skewer',
    rating: 1440,
    themes: ['skewer'],
    fen: '4r1k1/pp3ppp/2q5/3p4/P2Pn3/5N2/1PP2PPP/2RQ1BK1 b - - 0 1',
    setupMove: { from: 'c6', to: 'd7' },
    solution: [
      { from: 'f1', to: 'b5' },
      { from: 'd7', to: 'e7' },
      { from: 'b5', to: 'e8' },
    ],
    hintText: 'Black’s queen stepped onto d7 in front of the e8 rook. Launch your bishop to b5!',
  },
  {
    id: 'puz-035',
    title: 'Central File Endgame Skewer',
    rating: 1640,
    themes: ['skewer', 'endgame'],
    fen: '3R4/6k1/5pp1/p6p/P2p3P/4KPP1/8/5r2 w - - 0 1',
    setupMove: { from: 'e3', to: 'd4' },
    solution: [
      { from: 'f1', to: 'd1' },
      { from: 'd4', to: 'c5' },
      { from: 'd1', to: 'd8' },
    ],
    hintText: 'White’s king captured on the d-file directly in front of the d8 rook. Slide your rook to d1!',
  },

  // =========================================================================
  // DISCOVERED ATTACKS (Ratings 1220 - 1720)
  // =========================================================================
  {
    id: 'puz-036',
    title: 'Discovered Check Wins the Queen',
    rating: 1220,
    themes: ['discoveredAttack'],
    fen: 'r4r1k/ppq2ppp/2p5/8/3B4/8/PPP2PPP/3QR1K1 b - - 0 1',
    setupMove: { from: 'c7', to: 'd6' },
    solution: [
      { from: 'd4', to: 'g7' },
      { from: 'h8', to: 'g7' },
      { from: 'd1', to: 'd6' },
    ],
    hintText: 'Black’s queen walked onto the d-file behind your bishop. Move the bishop away with check!',
  },
  {
    id: 'puz-037',
    title: 'Rook X-Ray Discovered Check',
    rating: 1320,
    themes: ['discoveredAttack'],
    fen: '3r2k1/ppq2ppp/2p5/3b4/8/2P5/PPQ2PPP/R4R1K w - - 0 1',
    setupMove: { from: 'c2', to: 'd3' },
    solution: [
      { from: 'd5', to: 'g2' },
      { from: 'h1', to: 'g2' },
      { from: 'd8', to: 'd3' },
    ],
    hintText: 'White’s queen lined up with your d8 rook. Uncover the rook by capturing on g2 with check!',
  },
  {
    id: 'puz-038',
    title: 'Discovered Check Knight Ambush',
    rating: 1500,
    themes: ['discoveredAttack', 'fork'],
    fen: 'rnbqk3/pp3ppp/8/3pN3/3P4/8/PPP2PPP/2BQR1K1 b q - 0 1',
    setupMove: { from: 'b8', to: 'c6' },
    solution: [
      { from: 'e5', to: 'c6' },
      { from: 'c8', to: 'e6' },
      { from: 'c6', to: 'd8' },
    ],
    hintText: 'Capture on c6 to unleash a discovered check from your e1 rook while attacking Black’s queen!',
  },
  {
    id: 'puz-039',
    title: 'Classic Bxh7+ Discovered Attack',
    rating: 1720,
    themes: ['discoveredAttack', 'endgame'],
    fen: '2b1r1k1/pp3ppp/2p5/8/8/3B4/PPP2PPP/3R2K1 b - - 0 1',
    setupMove: { from: 'e8', to: 'd8' },
    solution: [
      { from: 'd3', to: 'h7' },
      { from: 'g8', to: 'h7' },
      { from: 'd1', to: 'd8' },
    ],
    hintText: 'Black’s rook stepped onto the d-file undefended. Clear the d-file with a checking bishop sacrifice!',
  },

  // =========================================================================
  // DEFLECTIONS & HIGH-RATED SACRIFICES (Ratings 1560 - 2040)
  // =========================================================================
  {
    id: 'puz-040',
    title: 'Bishop Deflection & Skewer',
    rating: 1780,
    themes: ['deflection', 'skewer', 'sacrifice'],
    fen: '8/ppr1qpkp/2p3p1/8/8/Q7/PPP2PPP/2BR2K1 b - - 0 1',
    setupMove: { from: 'e7', to: 'f8' },
    solution: [
      { from: 'c1', to: 'h6' },
      { from: 'g7', to: 'h6' },
      { from: 'a3', to: 'f8' },
    ],
    hintText: 'Only the g7 king defends f8. Sacrifice your bishop on h6 to deflect the king or skewer the queen!',
  },
  {
    id: 'puz-041',
    title: 'Overloaded Queen Deflection',
    rating: 1560,
    themes: ['deflection'],
    fen: '4r1k1/ppp2pp1/2n2q1p/8/8/4B2P/PPPQ1PP1/4R1K1 w - - 0 1',
    setupMove: { from: 'e3', to: 'f4' },
    solution: [
      { from: 'e8', to: 'e1' },
      { from: 'd2', to: 'e1' },
      { from: 'f6', to: 'f4' },
    ],
    hintText: 'White’s queen must protect both e1 and f4. Trade on e1 with check to deflect it off f4!',
  },
  {
    id: 'puz-042',
    title: 'Philidor’s Full Smothered Mate',
    rating: 1860,
    themes: ['sacrifice', 'discoveredAttack', 'deflection'],
    fen: 'r6k/pp3Npp/2p2p2/q7/8/1Q6/PPP2PPP/R5K1 b - - 0 1',
    setupMove: { from: 'h8', to: 'g8' },
    solution: [
      { from: 'f7', to: 'h6' },
      { from: 'g8', to: 'h8' },
      { from: 'b3', to: 'g8' },
      { from: 'a8', to: 'g8' },
      { from: 'h6', to: 'f7' },
    ],
    hintText: 'Start with a double check on h6, then sacrifice your queen on g8 to smother the king in the corner!',
  },
  {
    id: 'puz-043',
    title: 'Corner Rook Sacrifice Mate in 3',
    rating: 1940,
    themes: ['sacrifice'],
    fen: 'r4rk1/pp3p2/2p2Pp1/7q/8/8/PPPQ2P1/6KR b - - 0 1',
    setupMove: { from: 'h5', to: 'b5' },
    solution: [
      { from: 'h1', to: 'h8' },
      { from: 'g8', to: 'h8' },
      { from: 'd2', to: 'h6' },
      { from: 'h8', to: 'g8' },
      { from: 'h6', to: 'g7' },
    ],
    hintText: 'Black left the h-file open. Sacrifice your rook on h8 to drag the king into a queen check on h6!',
  },
  {
    id: 'puz-044',
    title: 'Damiano-Style Rook Sacrifice Mate in 3',
    rating: 2040,
    themes: ['sacrifice'],
    fen: '3q2kr/pp3pp1/3b4/8/8/1Q6/PPP2PP1/R4RK1 w - - 0 1',
    setupMove: { from: 'b3', to: 'b7' },
    solution: [
      { from: 'h8', to: 'h1' },
      { from: 'g1', to: 'h1' },
      { from: 'd8', to: 'h4' },
      { from: 'h1', to: 'g1' },
      { from: 'h4', to: 'h2' },
    ],
    hintText: 'White’s queen abandoned the third rank. Crash in on h1 with the rook, then swing the queen to h4!',
  },

  // =========================================================================
  // PROMOTIONS & ENDGAMES (Ratings 1180 - 2100)
  // =========================================================================
  {
    id: 'puz-045',
    title: 'Rook Deflection Promotion',
    rating: 1180,
    themes: ['promotion', 'endgame'],
    fen: 'r7/1P3pk1/P5p1/8/8/6P1/5PKP/2R5 b - - 0 1',
    setupMove: { from: 'a8', to: 'b8' },
    solution: [
      { from: 'c1', to: 'c8' },
      { from: 'b8', to: 'c8' },
      { from: 'b7', to: 'c8', promotion: 'q' },
    ],
    hintText: 'Challenge the blockading rook on the eighth rank—your a6 pawn guards b7 so you force promotion!',
  },
  {
    id: 'puz-046',
    title: 'Underpromotion Knight Fork Escape',
    rating: 1620,
    themes: ['promotion', 'endgame', 'fork'],
    fen: '8/pp2Ppkp/1q4p1/8/8/8/PP4PP/7K b - - 0 1',
    setupMove: { from: 'b6', to: 'f6' },
    solution: [
      { from: 'e7', to: 'e8', promotion: 'n' },
      { from: 'g7', to: 'f8' },
      { from: 'e8', to: 'f6' },
    ],
    hintText: 'Queening runs into Qa1+ mate! Underpromote with check to fork Black’s king and queen!',
  },
  {
    id: 'puz-047',
    title: 'Endgame Back-Rank Promotion Fork',
    rating: 1400,
    themes: ['promotion', 'endgame'],
    fen: '4r3/p4pk1/6p1/8/8/6P1/P2p1P1P/R5K1 w - - 0 1',
    setupMove: { from: 'a1', to: 'd1' },
    solution: [
      { from: 'e8', to: 'e1' },
      { from: 'd1', to: 'e1' },
      { from: 'd2', to: 'e1', promotion: 'q' },
    ],
    hintText: 'Force White’s blockading rook off d1 by checking on e1—then promote with check!',
  },
  {
    id: 'puz-048',
    title: 'Grandmaster Decoy Promotion Mate',
    rating: 2100,
    themes: ['endgame', 'promotion', 'sacrifice'],
    fen: '1k3r1R/p4ppp/n1PP4/B7/8/8/5PPP/6K1 b - - 0 1',
    setupMove: { from: 'f8', to: 'c8' },
    solution: [
      { from: 'h8', to: 'c8' },
      { from: 'b8', to: 'c8' },
      { from: 'd6', to: 'd7' },
      { from: 'c8', to: 'b8' },
      { from: 'd7', to: 'd8', promotion: 'q' },
    ],
    hintText: 'Eliminate the blockade on c8 with a rook sacrifice, then march d7+ and promote to checkmate!',
  },
];

export function checkPuzzleMove(
  puzzle: ChessPuzzle,
  currentGame: FideChessGame,
  stepIndex: number,
  move: MoveInput
): 'correct_step' | 'solved' | 'wrong' {
  if (currentGame.isGameOver()) return 'wrong';
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= puzzle.solution.length) {
    return 'wrong';
  }

  const legalMoves = currentGame.getLegalMoves(move.from);
  const matchedLegal = legalMoves.find(
    (m) =>
      m.from === move.from &&
      m.to === move.to &&
      (m.promotion ?? undefined) === (move.promotion ?? undefined)
  );
  if (!matchedLegal) {
    return 'wrong';
  }

  const expected = puzzle.solution[stepIndex];
  const matchesExpected =
    move.from === expected.from &&
    move.to === expected.to &&
    (move.promotion ?? undefined) === (expected.promotion ?? undefined);

  if (matchesExpected) {
    return stepIndex >= puzzle.solution.length - 1 ? 'solved' : 'correct_step';
  }

  // Smart checkmate grace: any legal move delivering immediate checkmate solves the puzzle.
  const probe = new FideChessGame(currentGame.toFen());
  const rec = probe.makeMove(move);
  if (rec.isCheckmate) {
    return 'solved';
  }

  return 'wrong';
}

export function computeNextPuzzleRating(
  playerRating: number,
  puzzleRating: number,
  solved: boolean
): number {
  const expectedScore = 1 / (1 + Math.pow(10, (puzzleRating - playerRating) / 400));
  const actualScore = solved ? 1 : 0;
  const nextRating = Math.round(playerRating + 24 * (actualScore - expectedScore));
  return Math.max(400, Math.min(2800, nextRating));
}

export function pickNextPuzzle(opts: {
  solvedIds: ReadonlySet<string>;
  theme?: PuzzleTheme | 'all';
  targetRating?: number;
  excludeId?: string;
}): ChessPuzzle {
  const targetRating = opts.targetRating ?? 1200;
  const themePool =
    opts.theme && opts.theme !== 'all'
      ? TACTICS_PUZZLES.filter((p) => p.themes.includes(opts.theme as PuzzleTheme))
      : TACTICS_PUZZLES;
  const basePool = themePool.length > 0 ? themePool : TACTICS_PUZZLES;

  let candidates = basePool.filter(
    (p) => !opts.solvedIds.has(p.id) && p.id !== opts.excludeId
  );
  if (candidates.length === 0) {
    candidates = basePool.filter((p) => !opts.solvedIds.has(p.id));
  }
  if (candidates.length === 0) {
    candidates = basePool.filter((p) => p.id !== opts.excludeId);
  }
  if (candidates.length === 0) {
    candidates = [...basePool];
  }

  candidates.sort((a, b) => {
    const diffA = Math.abs(a.rating - targetRating);
    const diffB = Math.abs(b.rating - targetRating);
    if (diffA !== diffB) return diffA - diffB;
    if (a.rating !== b.rating) return a.rating - b.rating;
    return a.id.localeCompare(b.id);
  });

  return candidates[0];
}
