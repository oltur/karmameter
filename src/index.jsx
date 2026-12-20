import 'babel-polyfill';
import 'styles';


import React from 'react';
import ReactDOM from 'react-dom';
import MuiThemeProvider from 'material-ui/styles/MuiThemeProvider';
import { render } from 'react-dom';
import { Provider } from 'react-redux';

import configureStore from './store/configureStore';
import App from './components/App';

const store = configureStore();
const rootElement = document.getElementById('app');

render(
  <MuiThemeProvider>
    <Provider store={store}>
      <App />
    </Provider>
  </MuiThemeProvider>,
  rootElement
);

// Dev-only hot reload (webpack's own HMR runtime, no react-hot-loader needed).
if (module.hot) {
  module.hot.accept('./components/App', () => {
    const NextApp = require('./components/App').default;

    render(
      <MuiThemeProvider>
        <Provider store={store}>
          <NextApp />
        </Provider>
      </MuiThemeProvider>,
      rootElement
    );
  });
}
