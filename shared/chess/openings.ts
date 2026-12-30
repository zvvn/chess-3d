export interface OpeningInfo {
  eco: string;
  name: string;
  variation?: string;
  moves: string[];
}

/**
 * Curated Encyclopedia of Chess Openings (ECO A00–E99) database.
 * Each entry stores canonical FIDE Standard Algebraic Notation (SAN) moves from the initial position.
 */
export const ECO_OPENINGS: readonly OpeningInfo[] = [
  // =========================================================================
  // A00–A09: Uncommon Openings, Bird, Nimzowitsch-Larsen, Reti
  // =========================================================================
  { eco: 'A00', name: 'Anderssen Opening', moves: ['a3'] },
  { eco: 'A00', name: 'Ware Opening', moves: ['a4'] },
  { eco: 'A00', name: 'Polish Opening', moves: ['b4'] },
  { eco: 'A00', name: 'Polish Opening', variation: 'Orangutan', moves: ['b4', 'e5', 'Bb2'] },
  { eco: 'A00', name: 'Saragossa Opening', moves: ['c3'] },
  { eco: 'A00', name: 'Mieses Opening', moves: ['d3'] },
  { eco: 'A00', name: "Van't Kruijs Opening", moves: ['e3'] },
  { eco: 'A00', name: 'Barnes Opening', moves: ['f3'] },
  { eco: 'A00', name: 'Grob Opening', moves: ['g4'] },
  { eco: 'A00', name: "Benko's Opening", moves: ['g3'] },
  { eco: 'A00', name: 'Clemenz Opening', moves: ['h3'] },
  { eco: 'A00', name: 'Dunst Opening', moves: ['Nc3'] },
  { eco: 'A01', name: 'Nimzowitsch-Larsen Attack', moves: ['b3'] },
  { eco: 'A01', name: 'Nimzowitsch-Larsen Attack', variation: 'Modern Variation', moves: ['b3', 'e5', 'Bb2', 'Nc6'] },
  { eco: 'A02', name: "Bird's Opening", moves: ['f4'] },
  { eco: 'A02', name: "Bird's Opening", variation: "From's Gambit", moves: ['f4', 'e5', 'fxe5', 'd6'] },
  { eco: 'A03', name: "Bird's Opening", variation: 'Dutch Variation', moves: ['f4', 'd5'] },
  { eco: 'A04', name: 'Réti Opening', moves: ['Nf3'] },
  { eco: 'A04', name: 'Réti Opening', variation: 'Sicilian Invitation', moves: ['Nf3', 'c5'] },
  { eco: 'A05', name: 'Réti Opening', variation: 'King\'s Indian Attack', moves: ['Nf3', 'Nf6'] },
  { eco: 'A06', name: 'Réti Opening', moves: ['Nf3', 'd5'] },
  { eco: 'A07', name: "King's Indian Attack", moves: ['Nf3', 'd5', 'g3'] },
  { eco: 'A07', name: "King's Indian Attack", variation: 'Main Line', moves: ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2'] },
  { eco: 'A09', name: 'Réti Opening', variation: 'Réti Gambit', moves: ['Nf3', 'd5', 'c4'] },
  { eco: 'A09', name: 'Réti Opening', variation: 'Accepted', moves: ['Nf3', 'd5', 'c4', 'dxc4'] },
  { eco: 'A09', name: 'Réti Opening', variation: 'Advance Variation', moves: ['Nf3', 'd5', 'c4', 'd4'] },

  // =========================================================================
  // A10–A39: English Opening
  // =========================================================================
  { eco: 'A10', name: 'English Opening', moves: ['c4'] },
  { eco: 'A10', name: 'English Opening', variation: 'Anglo-Dutch', moves: ['c4', 'f5'] },
  { eco: 'A13', name: 'English Opening', variation: 'Agincourt Defense', moves: ['c4', 'e6'] },
  { eco: 'A15', name: 'English Opening', variation: 'Anglo-Indian Defense', moves: ['c4', 'Nf6'] },
  { eco: 'A16', name: 'English Opening', variation: 'Anglo-Indian', moves: ['c4', 'Nf6', 'Nc3'] },
  { eco: 'A20', name: 'English Opening', variation: "King's English", moves: ['c4', 'e5'] },
  { eco: 'A21', name: 'English Opening', variation: 'Reversed Sicilian', moves: ['c4', 'e5', 'Nc3'] },
  { eco: 'A22', name: 'English Opening', variation: 'Two Knights', moves: ['c4', 'e5', 'Nc3', 'Nf6'] },
  { eco: 'A25', name: 'English Opening', variation: 'Closed', moves: ['c4', 'e5', 'Nc3', 'Nc6', 'g3'] },
  { eco: 'A28', name: 'English Opening', variation: 'Four Knights', moves: ['c4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6'] },
  { eco: 'A30', name: 'English Opening', variation: 'Symmetrical', moves: ['c4', 'c5'] },
  { eco: 'A34', name: 'English Opening', variation: 'Symmetrical Four Knights', moves: ['c4', 'c5', 'Nc3', 'Nc6', 'Nf3', 'Nf6'] },

  // =========================================================================
  // A40–A99: Queen's Pawn Irregular, Trompowsky, London, Benoni, Benko, Dutch
  // =========================================================================
  { eco: 'A40', name: "Queen's Pawn Game", moves: ['d4'] },
  { eco: 'A40', name: "Queen's Pawn Game", variation: 'Englund Gambit', moves: ['d4', 'e5', 'dxe5'] },
  { eco: 'A40', name: "Queen's Pawn Game", variation: 'Modern Defense', moves: ['d4', 'g6'] },
  { eco: 'A41', name: "Queen's Pawn Game", variation: 'Old Indian', moves: ['d4', 'd6'] },
  { eco: 'A43', name: 'Old Benoni Defense', moves: ['d4', 'c5'] },
  { eco: 'A45', name: 'Indian Defense', moves: ['d4', 'Nf6'] },
  { eco: 'A45', name: 'Trompowsky Attack', moves: ['d4', 'Nf6', 'Bg5'] },
  { eco: 'A45', name: 'London System', moves: ['d4', 'Nf6', 'Bf4'] },
  { eco: 'A45', name: 'London System', variation: 'Classical Setup', moves: ['d4', 'Nf6', 'Bf4', 'd5', 'e3'] },
  { eco: 'A46', name: 'Torre Attack', moves: ['d4', 'Nf6', 'Nf3', 'e6', 'Bg5'] },
  { eco: 'A48', name: 'London System', variation: 'East Indian', moves: ['d4', 'Nf6', 'Nf3', 'g6', 'Bf4'] },
  { eco: 'A50', name: 'Indian Defense', moves: ['d4', 'Nf6', 'c4'] },
  { eco: 'A51', name: 'Budapest Gambit', moves: ['d4', 'Nf6', 'c4', 'e5'] },
  { eco: 'A52', name: 'Budapest Gambit', variation: 'Accepted', moves: ['d4', 'Nf6', 'c4', 'e5', 'dxe5', 'Ng4'] },
  { eco: 'A53', name: 'Old Indian Defense', moves: ['d4', 'Nf6', 'c4', 'd6'] },
  { eco: 'A56', name: 'Benoni Defense', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5'] },
  { eco: 'A57', name: 'Benko Gambit', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'b5'] },
  { eco: 'A58', name: 'Benko Gambit', variation: 'Accepted', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'b5', 'cxb5', 'a6', 'bxa6'] },
  { eco: 'A60', name: 'Modern Benoni', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6'] },
  { eco: 'A65', name: 'Modern Benoni', variation: 'Main Line', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6', 'Nc3', 'exd5', 'cxd5', 'd6', 'e4', 'g6'] },
  { eco: 'A70', name: 'Modern Benoni', variation: 'Classical', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6', 'Nc3', 'exd5', 'cxd5', 'd6', 'e4', 'g6', 'Nf3', 'Bg7'] },
  { eco: 'A80', name: 'Dutch Defense', moves: ['d4', 'f5'] },
  { eco: 'A81', name: 'Dutch Defense', variation: 'Fianchetto', moves: ['d4', 'f5', 'g3'] },
  { eco: 'A83', name: 'Dutch Defense', variation: 'Staunton Gambit', moves: ['d4', 'f5', 'e4', 'fxe4', 'Nc3'] },
  { eco: 'A85', name: 'Dutch Defense', variation: "Queen's Knight", moves: ['d4', 'f5', 'c4', 'Nf6', 'Nc3'] },
  { eco: 'A87', name: 'Dutch Defense', variation: 'Leningrad Variation', moves: ['d4', 'f5', 'c4', 'Nf6', 'g3', 'g6', 'Bg2', 'Bg7', 'Nf3'] },
  { eco: 'A90', name: 'Dutch Defense', variation: 'Stonewall', moves: ['d4', 'f5', 'c4', 'Nf6', 'g3', 'e6', 'Bg2', 'd5'] },

  // =========================================================================
  // B00–B19: Semi-Open 1.e4 (Scandinavian, Alekhine, Modern, Pirc, Caro-Kann)
  // =========================================================================
  { eco: 'B00', name: "King's Pawn Game", moves: ['e4'] },
  { eco: 'B00', name: "Owen's Defense", moves: ['e4', 'b6'] },
  { eco: 'B00', name: 'Nimzowitsch Defense', moves: ['e4', 'Nc6'] },
  { eco: 'B01', name: 'Scandinavian Defense', moves: ['e4', 'd5'] },
  { eco: 'B01', name: 'Scandinavian Defense', variation: 'Mieses-Kotrč', moves: ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5'] },
  { eco: 'B01', name: 'Scandinavian Defense', variation: 'Modern', moves: ['e4', 'd5', 'exd5', 'Nf6'] },
  { eco: 'B02', name: "Alekhine's Defense", moves: ['e4', 'Nf6'] },
  { eco: 'B02', name: "Alekhine's Defense", variation: 'Chase Variation', moves: ['e4', 'Nf6', 'e5', 'Nd5'] },
  { eco: 'B03', name: "Alekhine's Defense", variation: 'Four Pawns Attack', moves: ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6', 'c4', 'Nb6', 'f4'] },
  { eco: 'B04', name: "Alekhine's Defense", variation: 'Modern Variation', moves: ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6', 'Nf3'] },
  { eco: 'B06', name: 'Modern Defense', moves: ['e4', 'g6'] },
  { eco: 'B06', name: 'Modern Defense', variation: 'Robatsch', moves: ['e4', 'g6', 'd4', 'Bg7', 'Nc3', 'd6'] },
  { eco: 'B07', name: 'Pirc Defense', moves: ['e4', 'd6'] },
  { eco: 'B07', name: 'Pirc Defense', variation: 'Main Line', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3'] },
  { eco: 'B08', name: 'Pirc Defense', variation: 'Classical', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Nf3', 'Bg7', 'Be2'] },
  { eco: 'B09', name: 'Pirc Defense', variation: 'Austrian Attack', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'f4'] },
  { eco: 'B10', name: 'Caro-Kann Defense', moves: ['e4', 'c6'] },
  { eco: 'B10', name: 'Caro-Kann Defense', variation: 'Two Knights Attack', moves: ['e4', 'c6', 'Nc3', 'd5', 'Nf3'] },
  { eco: 'B12', name: 'Caro-Kann Defense', moves: ['e4', 'c6', 'd4', 'd5'] },
  { eco: 'B12', name: 'Caro-Kann Defense', variation: 'Advance Variation', moves: ['e4', 'c6', 'd4', 'd5', 'e5'] },
  { eco: 'B12', name: 'Caro-Kann Defense', variation: 'Fantasy Variation', moves: ['e4', 'c6', 'd4', 'd5', 'f3'] },
  { eco: 'B13', name: 'Caro-Kann Defense', variation: 'Exchange Variation', moves: ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5'] },
  { eco: 'B13', name: 'Caro-Kann Defense', variation: 'Panov-Botvinnik Attack', moves: ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'c4', 'Nf6', 'Nc3'] },
  { eco: 'B15', name: 'Caro-Kann Defense', variation: 'Main Line', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4'] },
  { eco: 'B15', name: 'Caro-Kann Defense', variation: 'Tartakower Variation', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Nxf6+', 'exf6'] },
  { eco: 'B17', name: 'Caro-Kann Defense', variation: 'Karpov Variation', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7'] },
  { eco: 'B18', name: 'Caro-Kann Defense', variation: 'Classical Variation', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5'] },
  { eco: 'B19', name: 'Caro-Kann Defense', variation: 'Classical Main Line', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6', 'Nf3', 'Nd7'] },

  // =========================================================================
  // B20–B99: Sicilian Defense
  // =========================================================================
  { eco: 'B20', name: 'Sicilian Defense', moves: ['e4', 'c5'] },
  { eco: 'B20', name: 'Sicilian Defense', variation: 'Bowdler Attack', moves: ['e4', 'c5', 'Bc4'] },
  { eco: 'B21', name: 'Sicilian Defense', variation: 'Smith-Morra Gambit', moves: ['e4', 'c5', 'd4', 'cxd4', 'c3'] },
  { eco: 'B21', name: 'Sicilian Defense', variation: 'McDonnell Attack', moves: ['e4', 'c5', 'f4'] },
  { eco: 'B22', name: 'Sicilian Defense', variation: 'Alapin Variation', moves: ['e4', 'c5', 'c3'] },
  { eco: 'B22', name: 'Sicilian Defense', variation: 'Alapin (2...Nf6)', moves: ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5'] },
  { eco: 'B22', name: 'Sicilian Defense', variation: 'Alapin (2...d5)', moves: ['e4', 'c5', 'c3', 'd5', 'exd5', 'Qxd5'] },
  { eco: 'B23', name: 'Sicilian Defense', variation: 'Closed', moves: ['e4', 'c5', 'Nc3'] },
  { eco: 'B23', name: 'Sicilian Defense', variation: 'Grand Prix Attack', moves: ['e4', 'c5', 'Nc3', 'Nc6', 'f4'] },
  { eco: 'B25', name: 'Sicilian Defense', variation: 'Closed Main Line', moves: ['e4', 'c5', 'Nc3', 'Nc6', 'g3', 'g6', 'Bg2', 'Bg7', 'd3', 'd6'] },
  { eco: 'B27', name: 'Sicilian Defense', variation: 'Hyperaccelerated Dragon', moves: ['e4', 'c5', 'Nf3', 'g6'] },
  { eco: 'B30', name: 'Sicilian Defense', variation: 'Old Sicilian', moves: ['e4', 'c5', 'Nf3', 'Nc6'] },
  { eco: 'B30', name: 'Sicilian Defense', variation: 'Rossolimo Variation', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'Bb5'] },
  { eco: 'B32', name: 'Sicilian Defense', variation: 'Open', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4'] },
  { eco: 'B32', name: 'Sicilian Defense', variation: 'Kalashnikov', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'e5', 'Nb5', 'd6'] },
  { eco: 'B33', name: 'Sicilian Defense', variation: 'Sveshnikov Variation', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5'] },
  { eco: 'B34', name: 'Sicilian Defense', variation: 'Accelerated Dragon', moves: ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'g6'] },
  { eco: 'B40', name: 'Sicilian Defense', variation: 'French Variation', moves: ['e4', 'c5', 'Nf3', 'e6'] },
  { eco: 'B41', name: 'Sicilian Defense', variation: 'Kan Variation', moves: ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'a6'] },
  { eco: 'B45', name: 'Sicilian Defense', variation: 'Taimanov Variation', moves: ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'Nc6', 'Nc3'] },
  { eco: 'B50', name: 'Sicilian Defense', moves: ['e4', 'c5', 'Nf3', 'd6'] },
  { eco: 'B51', name: 'Sicilian Defense', variation: 'Moscow Variation', moves: ['e4', 'c5', 'Nf3', 'd6', 'Bb5+'] },
  { eco: 'B54', name: 'Sicilian Defense', variation: 'Open', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4'] },
  { eco: 'B56', name: 'Sicilian Defense', variation: 'Classical', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'] },
  { eco: 'B60', name: 'Sicilian Defense', variation: 'Richter-Rauzer', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6', 'Bg5'] },
  { eco: 'B70', name: 'Sicilian Defense', variation: 'Dragon Variation', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6'] },
  { eco: 'B76', name: 'Sicilian Defense', variation: 'Dragon Yugoslav Attack', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7', 'f3', 'O-O', 'Qd2', 'Nc6'] },
  { eco: 'B80', name: 'Sicilian Defense', variation: 'Scheveningen Variation', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e6'] },
  { eco: 'B90', name: 'Sicilian Defense', variation: 'Najdorf Variation', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'] },
  { eco: 'B90', name: 'Sicilian Defense', variation: 'Najdorf English Attack', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e5', 'Nb3'] },
  { eco: 'B92', name: 'Sicilian Defense', variation: 'Najdorf Opocensky', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2'] },
  { eco: 'B96', name: 'Sicilian Defense', variation: 'Najdorf Bg5', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Bg5'] },

  // =========================================================================
  // C00–C19: French Defense
  // =========================================================================
  { eco: 'C00', name: 'French Defense', moves: ['e4', 'e6'] },
  { eco: 'C00', name: 'French Defense', variation: "King's Indian Attack", moves: ['e4', 'e6', 'd3', 'd5', 'Nd2'] },
  { eco: 'C01', name: 'French Defense', variation: 'Exchange Variation', moves: ['e4', 'e6', 'd4', 'd5', 'exd5', 'exd5'] },
  { eco: 'C02', name: 'French Defense', variation: 'Advance Variation', moves: ['e4', 'e6', 'd4', 'd5', 'e5'] },
  { eco: 'C02', name: 'French Defense', variation: 'Advance Paulsen', moves: ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3'] },
  { eco: 'C03', name: 'French Defense', variation: 'Tarrasch Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nd2'] },
  { eco: 'C05', name: 'French Defense', variation: 'Tarrasch Closed', moves: ['e4', 'e6', 'd4', 'd5', 'Nd2', 'Nf6'] },
  { eco: 'C07', name: 'French Defense', variation: 'Tarrasch Open', moves: ['e4', 'e6', 'd4', 'd5', 'Nd2', 'c5'] },
  { eco: 'C10', name: 'French Defense', variation: 'Paulsen Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3'] },
  { eco: 'C10', name: 'French Defense', variation: 'Rubinstein Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4'] },
  { eco: 'C11', name: 'French Defense', variation: 'Classical Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6'] },
  { eco: 'C11', name: 'French Defense', variation: 'Steinitz Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6', 'e5', 'Nfd7'] },
  { eco: 'C15', name: 'French Defense', variation: 'Winawer Variation', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Bb4'] },
  { eco: 'C18', name: 'French Defense', variation: 'Winawer Advance', moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Bb4', 'e5', 'c5', 'a3', 'Bxc3+', 'bxc3'] },

  // =========================================================================
  // C20–C59: Open Games (Center, Bishop, Vienna, King's Gambit, Philidor, Petroff, Scotch, Four Knights, Italian)
  // =========================================================================
  { eco: 'C20', name: "King's Pawn Opening", moves: ['e4', 'e5'] },
  { eco: 'C21', name: 'Center Game', moves: ['e4', 'e5', 'd4', 'exd4'] },
  { eco: 'C21', name: 'Danish Gambit', moves: ['e4', 'e5', 'd4', 'exd4', 'c3', 'dxc3', 'Bc4'] },
  { eco: 'C23', name: "Bishop's Opening", moves: ['e4', 'e5', 'Bc4'] },
  { eco: 'C24', name: "Bishop's Opening", variation: 'Berlin Defense', moves: ['e4', 'e5', 'Bc4', 'Nf6'] },
  { eco: 'C25', name: 'Vienna Game', moves: ['e4', 'e5', 'Nc3'] },
  { eco: 'C26', name: 'Vienna Game', variation: 'Falkbeer Variation', moves: ['e4', 'e5', 'Nc3', 'Nf6'] },
  { eco: 'C29', name: 'Vienna Gambit', moves: ['e4', 'e5', 'Nc3', 'Nf6', 'f4'] },
  { eco: 'C30', name: "King's Gambit", moves: ['e4', 'e5', 'f4'] },
  { eco: 'C30', name: "King's Gambit Declined", variation: 'Classical', moves: ['e4', 'e5', 'f4', 'Bc5'] },
  { eco: 'C31', name: "King's Gambit Declined", variation: 'Falkbeer Countergambit', moves: ['e4', 'e5', 'f4', 'd5'] },
  { eco: 'C33', name: "King's Gambit Accepted", moves: ['e4', 'e5', 'f4', 'exf4'] },
  { eco: 'C36', name: "King's Gambit Accepted", variation: 'Modern Defense', moves: ['e4', 'e5', 'f4', 'exf4', 'Nf3', 'd5'] },
  { eco: 'C40', name: "King's Knight Opening", moves: ['e4', 'e5', 'Nf3'] },
  { eco: 'C40', name: 'Latvian Gambit', moves: ['e4', 'e5', 'Nf3', 'f5'] },
  { eco: 'C40', name: 'Elephant Gambit', moves: ['e4', 'e5', 'Nf3', 'd5'] },
  { eco: 'C41', name: 'Philidor Defense', moves: ['e4', 'e5', 'Nf3', 'd6'] },
  { eco: 'C41', name: 'Philidor Defense', variation: 'Exchange Variation', moves: ['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Nxd4'] },
  { eco: 'C42', name: "Petroff's Defense", moves: ['e4', 'e5', 'Nf3', 'Nf6'] },
  { eco: 'C42', name: "Petroff's Defense", variation: 'Classical Attack', moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4', 'd4'] },
  { eco: 'C43', name: "Petroff's Defense", variation: 'Modern Attack', moves: ['e4', 'e5', 'Nf3', 'Nf6', 'd4'] },
  { eco: 'C44', name: "King's Knight Opening", variation: 'Normal Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6'] },
  { eco: 'C44', name: 'Ponziani Opening', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'c3'] },
  { eco: 'C44', name: 'Scotch Gambit', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Bc4'] },
  { eco: 'C45', name: 'Scotch Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4'] },
  { eco: 'C45', name: 'Scotch Game', variation: 'Classical Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Bc5'] },
  { eco: 'C45', name: 'Scotch Game', variation: 'Schmidt Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6'] },
  { eco: 'C46', name: 'Three Knights Opening', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3'] },
  { eco: 'C47', name: 'Four Knights Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6'] },
  { eco: 'C47', name: 'Four Knights Game', variation: 'Scotch Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'd4'] },
  { eco: 'C48', name: 'Four Knights Game', variation: 'Spanish Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bb5'] },
  { eco: 'C50', name: 'Italian Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
  { eco: 'C50', name: 'Italian Game', variation: 'Hungarian Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Be7'] },
  { eco: 'C50', name: 'Italian Game', variation: 'Giuoco Pianissimo', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3'] },
  { eco: 'C51', name: 'Italian Game', variation: 'Evans Gambit', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4'] },
  { eco: 'C51', name: 'Italian Game', variation: 'Evans Gambit Accepted', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4'] },
  { eco: 'C53', name: 'Italian Game', variation: 'Giuoco Piano', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'] },
  { eco: 'C54', name: 'Italian Game', variation: 'Giuoco Piano Classical', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4'] },
  { eco: 'C55', name: 'Italian Game', variation: 'Two Knights Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'] },
  { eco: 'C57', name: 'Italian Game', variation: 'Fried Liver Attack', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5', 'Nxf7'] },
  { eco: 'C58', name: 'Italian Game', variation: 'Two Knights Polerio', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Na5'] },

  // =========================================================================
  // C60–C99: Ruy Lopez (Spanish Opening)
  // =========================================================================
  { eco: 'C60', name: 'Ruy Lopez', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
  { eco: 'C62', name: 'Ruy Lopez', variation: 'Old Steinitz Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'd6'] },
  { eco: 'C63', name: 'Ruy Lopez', variation: 'Schliemann Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'f5'] },
  { eco: 'C64', name: 'Ruy Lopez', variation: 'Classical Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Bc5'] },
  { eco: 'C65', name: 'Ruy Lopez', variation: 'Berlin Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6'] },
  { eco: 'C67', name: 'Ruy Lopez', variation: 'Berlin Endgame', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nxe4', 'd4', 'Nd6', 'Bxc6', 'dxc6', 'dxe5', 'Nf5', 'Qxd8+', 'Kxd8'] },
  { eco: 'C68', name: 'Ruy Lopez', variation: 'Exchange Variation', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6'] },
  { eco: 'C70', name: 'Ruy Lopez', variation: 'Morphy Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4'] },
  { eco: 'C77', name: 'Ruy Lopez', variation: 'Morphy Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'] },
  { eco: 'C78', name: 'Ruy Lopez', variation: 'Archangelsk / Morphy', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'b5', 'Bb3'] },
  { eco: 'C80', name: 'Ruy Lopez', variation: 'Open Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Nxe4'] },
  { eco: 'C84', name: 'Ruy Lopez', variation: 'Closed Defense', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7'] },
  { eco: 'C88', name: 'Ruy Lopez', variation: 'Closed Anti-Marshall', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'O-O', 'a4'] },
  { eco: 'C89', name: 'Ruy Lopez', variation: 'Marshall Attack', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'O-O', 'c3', 'd5'] },
  { eco: 'C92', name: 'Ruy Lopez', variation: 'Closed Main Line', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3'] },

  // =========================================================================
  // D00–D69: Closed Games, London System, Queen's Gambit, Slav, Semi-Slav, QGD, QGA
  // =========================================================================
  { eco: 'D00', name: "Queen's Pawn Game", moves: ['d4', 'd5'] },
  { eco: 'D00', name: 'London System', moves: ['d4', 'd5', 'Bf4'] },
  { eco: 'D00', name: 'London System', variation: 'Main Line', moves: ['d4', 'd5', 'Bf4', 'Nf6', 'e3'] },
  { eco: 'D00', name: 'Blackmar-Diemer Gambit', moves: ['d4', 'd5', 'e4', 'dxe4', 'Nc3'] },
  { eco: 'D01', name: 'Richter-Veresov Attack', moves: ['d4', 'd5', 'Nc3', 'Nf6', 'Bg5'] },
  { eco: 'D01', name: 'Jobava London System', moves: ['d4', 'd5', 'Nc3', 'Nf6', 'Bf4'] },
  { eco: 'D02', name: "Queen's Pawn Game", variation: 'Zukertort', moves: ['d4', 'd5', 'Nf3'] },
  { eco: 'D02', name: 'London System', variation: 'Knight First', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4'] },
  { eco: 'D02', name: 'London System', variation: 'Indian Move Order', moves: ['d4', 'Nf6', 'Nf3', 'd5', 'Bf4'] },
  { eco: 'D04', name: 'Colle System', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'e3'] },
  { eco: 'D06', name: "Queen's Gambit", moves: ['d4', 'd5', 'c4'] },
  { eco: 'D06', name: "Queen's Gambit Declined", variation: 'Baltic Defense', moves: ['d4', 'd5', 'c4', 'Bf5'] },
  { eco: 'D06', name: "Queen's Gambit Declined", variation: 'Marshall Defense', moves: ['d4', 'd5', 'c4', 'Nf6'] },
  { eco: 'D07', name: "Queen's Gambit Declined", variation: 'Chigorin Defense', moves: ['d4', 'd5', 'c4', 'Nc6'] },
  { eco: 'D08', name: "Queen's Gambit Declined", variation: 'Albin Countergambit', moves: ['d4', 'd5', 'c4', 'e5'] },
  { eco: 'D10', name: 'Slav Defense', moves: ['d4', 'd5', 'c4', 'c6'] },
  { eco: 'D11', name: 'Slav Defense', variation: 'Modern Line', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6'] },
  { eco: 'D12', name: 'Slav Defense', variation: 'Quiet Variation', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'e3', 'Bf5'] },
  { eco: 'D13', name: 'Slav Defense', variation: 'Exchange Variation', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'cxd5', 'cxd5'] },
  { eco: 'D15', name: 'Slav Defense', variation: 'Three Knights', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3'] },
  { eco: 'D17', name: 'Slav Defense', variation: 'Czech Variation', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4', 'a4', 'Bf5'] },
  { eco: 'D20', name: "Queen's Gambit Accepted", moves: ['d4', 'd5', 'c4', 'dxc4'] },
  { eco: 'D21', name: "Queen's Gambit Accepted", variation: 'Normal', moves: ['d4', 'd5', 'c4', 'dxc4', 'Nf3'] },
  { eco: 'D24', name: "Queen's Gambit Accepted", variation: 'Two Knights', moves: ['d4', 'd5', 'c4', 'dxc4', 'Nf3', 'Nf6', 'Nc3'] },
  { eco: 'D27', name: "Queen's Gambit Accepted", variation: 'Classical', moves: ['d4', 'd5', 'c4', 'dxc4', 'Nf3', 'Nf6', 'e3', 'e6', 'Bxc4', 'c5', 'O-O'] },
  { eco: 'D30', name: "Queen's Gambit Declined", moves: ['d4', 'd5', 'c4', 'e6'] },
  { eco: 'D31', name: "Queen's Gambit Declined", variation: "Queen's Knight", moves: ['d4', 'd5', 'c4', 'e6', 'Nc3'] },
  { eco: 'D32', name: "Queen's Gambit Declined", variation: 'Tarrasch Defense', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'c5'] },
  { eco: 'D35', name: "Queen's Gambit Declined", variation: 'Exchange Variation', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'cxd5', 'exd5'] },
  { eco: 'D37', name: "Queen's Gambit Declined", variation: 'Three Knights', moves: ['d4', 'd5', 'c4', 'e6', 'Nf3', 'Nf6', 'Nc3'] },
  { eco: 'D37', name: "Queen's Gambit Declined", variation: 'Harrwitz Attack', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Nf3', 'Be7', 'Bf4'] },
  { eco: 'D38', name: "Queen's Gambit Declined", variation: 'Ragozin Defense', moves: ['d4', 'd5', 'c4', 'e6', 'Nf3', 'Nf6', 'Nc3', 'Bb4'] },
  { eco: 'D43', name: 'Semi-Slav Defense', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'e6'] },
  { eco: 'D43', name: 'Semi-Slav Defense', variation: 'QGD Move Order', moves: ['d4', 'd5', 'c4', 'e6', 'Nf3', 'Nf6', 'Nc3', 'c6'] },
  { eco: 'D45', name: 'Semi-Slav Defense', variation: 'Main Line', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'e6', 'e3', 'Nbd7'] },
  { eco: 'D46', name: 'Semi-Slav Defense', variation: 'Meran Variation', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'e6', 'e3', 'Nbd7', 'Bd3', 'dxc4', 'Bxc4', 'b5'] },
  { eco: 'D52', name: "Queen's Gambit Declined", variation: 'Cambridge Springs', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'e3', 'c6', 'Nf3', 'Qa5'] },
  { eco: 'D53', name: "Queen's Gambit Declined", variation: 'Main Line', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7'] },
  { eco: 'D63', name: "Queen's Gambit Declined", variation: 'Orthodox Defense', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'Nbd7', 'Rc1'] },

  // =========================================================================
  // D70–D99: Grünfeld Defense
  // =========================================================================
  { eco: 'D70', name: 'Neo-Grünfeld Defense', moves: ['d4', 'Nf6', 'c4', 'g6', 'g3', 'd5'] },
  { eco: 'D80', name: 'Grünfeld Defense', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'] },
  { eco: 'D85', name: 'Grünfeld Defense', variation: 'Exchange Variation', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'cxd5', 'Nxd5', 'e4', 'Nxc3', 'bxc3', 'Bg7'] },
  { eco: 'D90', name: 'Grünfeld Defense', variation: 'Three Knights', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'Nf3', 'Bg7'] },
  { eco: 'D94', name: 'Grünfeld Defense', variation: 'Closed', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'Nf3', 'Bg7', 'e3'] },
  { eco: 'D97', name: 'Grünfeld Defense', variation: 'Russian System', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'Nf3', 'Bg7', 'Qb3'] },

  // =========================================================================
  // E00–E99: Catalan, Bogo-Indian, Queen's Indian, Nimzo-Indian, King's Indian
  // =========================================================================
  { eco: 'E00', name: 'Catalan Opening', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3'] },
  { eco: 'E01', name: 'Catalan Opening', variation: 'Closed', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2'] },
  { eco: 'E04', name: 'Catalan Opening', variation: 'Open', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2', 'dxc4', 'Nf3'] },
  { eco: 'E06', name: 'Catalan Opening', variation: 'Closed Main Line', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2', 'Be7', 'Nf3', 'O-O', 'O-O'] },
  { eco: 'E11', name: 'Bogo-Indian Defense', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'Bb4+'] },
  { eco: 'E12', name: "Queen's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'] },
  { eco: 'E15', name: "Queen's Indian Defense", variation: 'Fianchetto', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6', 'g3'] },
  { eco: 'E17', name: "Queen's Indian Defense", variation: 'Classical', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6', 'g3', 'Bb7', 'Bg2', 'Be7'] },
  { eco: 'E20', name: 'Nimzo-Indian Defense', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'] },
  { eco: 'E24', name: 'Nimzo-Indian Defense', variation: 'Sämisch Variation', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'a3', 'Bxc3+', 'bxc3'] },
  { eco: 'E32', name: 'Nimzo-Indian Defense', variation: 'Classical Variation', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'Qc2'] },
  { eco: 'E41', name: 'Nimzo-Indian Defense', variation: 'Rubinstein System', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3'] },
  { eco: 'E46', name: 'Nimzo-Indian Defense', variation: 'Rubinstein Castled', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'O-O'] },
  { eco: 'E54', name: 'Nimzo-Indian Defense', variation: 'Main Line', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'O-O', 'Bd3', 'd5', 'Nf3', 'c5', 'O-O'] },
  { eco: 'E60', name: "King's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'g6'] },
  { eco: 'E61', name: "King's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'] },
  { eco: 'E62', name: "King's Indian Defense", variation: 'Fianchetto Variation', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'Nf3', 'd6', 'g3'] },
  { eco: 'E70', name: "King's Indian Defense", variation: 'Normal Variation', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6'] },
  { eco: 'E73', name: "King's Indian Defense", variation: 'Averbakh Variation', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Be2', 'O-O', 'Bg5'] },
  { eco: 'E76', name: "King's Indian Defense", variation: 'Four Pawns Attack', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'f4'] },
  { eco: 'E80', name: "King's Indian Defense", variation: 'Sämisch Variation', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'f3'] },
  { eco: 'E90', name: "King's Indian Defense", variation: 'Classical Variation', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O'] },
  { eco: 'E92', name: "King's Indian Defense", variation: 'Classical Main Line', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5'] },
  { eco: 'E97', name: "King's Indian Defense", variation: 'Mar del Plata', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6'] },
];

function normalizeSan(san: string): string {
  const trimmed = san.trim().replace(/[+#?!]+$/g, '');
  if (trimmed === '0-0') return 'O-O';
  if (trimmed === '0-0-0') return 'O-O-O';
  return trimmed;
}

interface IndexedOpening {
  readonly info: OpeningInfo;
  readonly normalizedMoves: readonly string[];
}

const INDEXED_OPENINGS: readonly IndexedOpening[] = ECO_OPENINGS.map((info) => ({
  info,
  normalizedMoves: info.moves.map(normalizeSan),
}));

/**
 * Returns the deepest matching ECO opening whose `moves` match the prefix of `history`.
 * Trailing check (`+`), mate (`#`), and annotation glyphs are stripped when comparing SAN.
 */
export function detectOpening(history: readonly { san: string }[]): OpeningInfo | null {
  if (history.length === 0) return null;

  const histSans = history.map((entry) => normalizeSan(entry.san));
  let best: OpeningInfo | null = null;
  let bestLen = 0;

  for (let i = 0; i < INDEXED_OPENINGS.length; i++) {
    const candidate = INDEXED_OPENINGS[i];
    const len = candidate.normalizedMoves.length;
    if (len === 0 || len > histSans.length || len <= bestLen) continue;

    let matches = true;
    for (let ply = 0; ply < len; ply++) {
      if (candidate.normalizedMoves[ply] !== histSans[ply]) {
        matches = false;
        break;
      }
    }

    if (matches) {
      best = candidate.info;
      bestLen = len;
    }
  }

  return best;
}

/**
 * Returns the ply length of the deepest matching ECO opening prefix (or 0 if none matches).
 */
export function getBookPlyCount(history: readonly { san: string }[]): number {
  const match = detectOpening(history);
  return match ? match.moves.length : 0;
}
