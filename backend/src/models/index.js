'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DataTypes, Sequelize } = require('sequelize');
const sequelize = require('../config/database');

const models = {};
const modelFiles = fs.readdirSync(__dirname)
  .filter((fileName) => fileName !== 'index.js' && fileName.endsWith('.js'))
  .sort();

for (const fileName of modelFiles) {
  const defineModel = require(path.join(__dirname, fileName));
  const model = defineModel(sequelize, DataTypes);
  models[model.name] = model;
}

for (const model of Object.values(models)) {
  if (typeof model.associate === 'function') {
    model.associate(models);
  }
}

module.exports = { ...models, sequelize, Sequelize };
