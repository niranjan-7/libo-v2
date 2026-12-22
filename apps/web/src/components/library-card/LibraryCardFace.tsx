import React from 'react';
import { LibraryCardDto } from '@library/contracts';
import { BookOpen } from 'lucide-react';
import { BarcodeSvg } from '../labels/BarcodeSvg';
import { brandColours } from '../branding/useBranding';
import { formatDate } from '../../lib/dates';

/** The visual card. Also what gets printed. */
export const LibraryCardFace: React.FC<{ card: LibraryCardDto; qrSrc: string | null }> = ({ card, qrSrc }) => (
  <div className="library-card-face print-library-card" aria-label={`Library card for ${card.holderName}`} style={brandColours(card.branding?.accent)}>
    <div className="library-card-top">
      <div className="library-card-brand">
        {/* A card saved on this device before branding existed has none. */}
        {card.branding?.logo ? <img src={card.branding.logo} alt="" className="brand-mark" /> : <BookOpen size={18} aria-hidden="true" />}
        <span>{card.libraryName}</span>
      </div>
      <span className="library-card-kind">Library Card</span>
    </div>

    <div className="library-card-body">
      <div className="library-card-qr">
        {qrSrc ? (
          <img src={qrSrc} alt={`QR code for card number ${card.cardNumber}`} width={132} height={132} />
        ) : (
          <div className="library-card-qr-placeholder" aria-hidden="true" />
        )}
      </div>
      <div className="library-card-details">
        <div className="library-card-holder">{card.holderName}</div>
        <div className="library-card-meta">
          {card.role.charAt(0) + card.role.slice(1).toLowerCase()} · Member since {formatDate(card.memberSince)}
        </div>
        <div className="library-card-number" aria-label="Card number">
          {card.cardNumber}
        </div>
        {card.status !== 'ACTIVE' && <div className="library-card-status">Membership {card.status.toLowerCase()}</div>}
      </div>
    </div>

    {/* Code 128 for the USB/handheld scanners most desks have, which can't read QR. */}
    <div className="library-card-barcode">
      <BarcodeSvg value={card.cardNumber} height="40px" />
    </div>
  </div>
);
