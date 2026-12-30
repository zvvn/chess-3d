import * as THREE from 'three';

export interface ChessTheme {
  id: string;
  name: string;
  background: number;
  fogColor: number;
  whitePiece: { color: number; roughness: number; metalness: number; clearcoat: number };
  blackPiece: { color: number; roughness: number; metalness: number; clearcoat: number };
  lightSquare: { color: number; roughness: number; metalness: number };
  darkSquare: { color: number; roughness: number; metalness: number };
  frame: { color: number; roughness: number; metalness: number };
  trim: { color: number; roughness: number; metalness: number };
  coordColor: string;
}

export const CHESS_THEMES: Record<string, ChessTheme> = {
  walnut: {
    id: 'walnut',
    name: 'Walnut & Ivory',
    background: 0x11141d,
    fogColor: 0x11141d,
    whitePiece: { color: 0xf2eadb, roughness: 0.22, metalness: 0.04, clearcoat: 0.45 },
    blackPiece: { color: 0x201d1c, roughness: 0.20, metalness: 0.08, clearcoat: 0.55 },
    lightSquare: { color: 0xe6d4b3, roughness: 0.34, metalness: 0.02 },
    darkSquare: { color: 0x5c3923, roughness: 0.32, metalness: 0.03 },
    frame: { color: 0x2a1810, roughness: 0.28, metalness: 0.05 },
    trim: { color: 0xd4a94f, roughness: 0.24, metalness: 0.88 },
    coordColor: '#d9b56c',
  },
  marble: {
    id: 'marble',
    name: 'Imperial Marble',
    background: 0x0e131a,
    fogColor: 0x0e131a,
    whitePiece: { color: 0xf4f6f9, roughness: 0.16, metalness: 0.06, clearcoat: 0.65 },
    blackPiece: { color: 0x232a35, roughness: 0.18, metalness: 0.14, clearcoat: 0.65 },
    lightSquare: { color: 0xdce2e8, roughness: 0.22, metalness: 0.04 },
    darkSquare: { color: 0x354b47, roughness: 0.22, metalness: 0.06 },
    frame: { color: 0x182126, roughness: 0.22, metalness: 0.10 },
    trim: { color: 0xcab682, roughness: 0.22, metalness: 0.86 },
    coordColor: '#cfd8df',
  },
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian & Gold',
    background: 0x090a0f,
    fogColor: 0x090a0f,
    whitePiece: { color: 0xe4d4b0, roughness: 0.22, metalness: 0.55, clearcoat: 0.35 },
    blackPiece: { color: 0x15171f, roughness: 0.26, metalness: 0.45, clearcoat: 0.45 },
    lightSquare: { color: 0x707784, roughness: 0.30, metalness: 0.15 },
    darkSquare: { color: 0x1d2029, roughness: 0.28, metalness: 0.18 },
    frame: { color: 0x11131a, roughness: 0.24, metalness: 0.25 },
    trim: { color: 0xe5be62, roughness: 0.18, metalness: 0.94 },
    coordColor: '#e5be62',
  },
};

export interface ThemeMaterials {
  whitePiece: THREE.MeshPhysicalMaterial;
  blackPiece: THREE.MeshPhysicalMaterial;
  lightSquare: THREE.MeshStandardMaterial;
  darkSquare: THREE.MeshStandardMaterial;
  frame: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
}

export function createThemeMaterials(theme: ChessTheme): ThemeMaterials {
  return {
    whitePiece: new THREE.MeshPhysicalMaterial({
      color: theme.whitePiece.color,
      roughness: theme.whitePiece.roughness,
      metalness: theme.whitePiece.metalness,
      clearcoat: theme.whitePiece.clearcoat,
      clearcoatRoughness: 0.14,
    }),
    blackPiece: new THREE.MeshPhysicalMaterial({
      color: theme.blackPiece.color,
      roughness: theme.blackPiece.roughness,
      metalness: theme.blackPiece.metalness,
      clearcoat: theme.blackPiece.clearcoat,
      clearcoatRoughness: 0.12,
    }),
    lightSquare: new THREE.MeshStandardMaterial({
      color: theme.lightSquare.color,
      roughness: theme.lightSquare.roughness,
      metalness: theme.lightSquare.metalness,
    }),
    darkSquare: new THREE.MeshStandardMaterial({
      color: theme.darkSquare.color,
      roughness: theme.darkSquare.roughness,
      metalness: theme.darkSquare.metalness,
    }),
    frame: new THREE.MeshStandardMaterial({
      color: theme.frame.color,
      roughness: theme.frame.roughness,
      metalness: theme.frame.metalness,
    }),
    trim: new THREE.MeshStandardMaterial({
      color: theme.trim.color,
      roughness: theme.trim.roughness,
      metalness: theme.trim.metalness,
    }),
  };
}
