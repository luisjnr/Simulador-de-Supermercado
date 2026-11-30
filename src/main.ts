import Phaser from 'phaser';
import { MarketManager } from './systems/economy/MarketManager';
import { MarketScene } from './game/scenes/MarketScene';
import { MarketUI } from './ui/MarketUI';
import './style.css';
import {MAP_WIDTH,MAP_HEIGHT} from './game/layout';
import {setupViewport} from './ui/Viewport';

const market = new MarketManager();
const marketScene = new MarketScene(market);

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-container',
  width: MAP_WIDTH,
  height: MAP_HEIGHT,
  // Toda interação usa controles DOM acessíveis, sem captura de toques pelo canvas.
  input: { mouse: false, touch: false, keyboard: false, gamepad: false },
  backgroundColor: '#e9dfca',
  scene: [marketScene],
  render: {
    antialias: false,
    pixelArt: true,
    roundPixels: true,
  },
  scale: {
    mode: Phaser.Scale.NONE,
    autoCenter: Phaser.Scale.NO_CENTER,
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
  },
};

const game = new Phaser.Game(config);
new MarketUI(market, game, marketScene);
setupViewport();

window.addEventListener('beforeunload', () => game.destroy(true));
