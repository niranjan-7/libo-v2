import React from 'react';
import { Link } from 'react-router-dom';
import { paths } from '../shell/navigation';

export const PrivacyLink: React.FC = () => <Link to={paths.privacy} style={{ color: 'var(--success-text)' }}>What we keep about you</Link>;
