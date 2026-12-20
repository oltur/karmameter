import React from 'react';
import PropTypes from 'prop-types';

// Replaces react-loader-advanced (deprecated, last published for React 0.13-era
// lifecycle methods). This app only ever mounts one of these at a time, so the
// library's loader-stack/priority machinery - built for coordinating several
// simultaneous loaders - was dead weight. These are its exact default styles,
// kept unchanged so the overlay looks identical to before.
const backgroundStyle = {
  display: 'block',
  position: 'absolute',
  top: 0,
  left: 0,
  width: '100%',
  height: '100%',
  backgroundColor: 'rgba(0,0,0,0.5)',
  zIndex: 10,
};

const foregroundStyle = {
  display: 'table',
  width: '100%',
  height: '100%',
  textAlign: 'center',
  zIndex: 20,
  color: 'white',
};

const messageStyle = {
  display: 'table-cell',
  verticalAlign: 'middle',
};

const LoadingOverlay = ({ show, message, children }) => (
  <div style={{ position: 'relative' }}>
    <div style={{ opacity: 1 }}>
      {children}
    </div>
    {show && (
      <div style={backgroundStyle}>
        <div style={foregroundStyle}>
          <div style={messageStyle}>
            {message}
          </div>
        </div>
      </div>
    )}
  </div>
);

LoadingOverlay.propTypes = {
  show: PropTypes.bool.isRequired,
  message: PropTypes.node,
  children: PropTypes.node,
};

LoadingOverlay.defaultProps = {
  message: 'loading...',
  children: null,
};

export default LoadingOverlay;
