class Config {
    constructor (def_config = '../shared/default_config.json') {
        this.config = require(def_config);
        const dotenv = require('dotenv');
        dotenv.config();
        if (process.env.PORT) this.config.port = process.env.PORT;
        if (process.env.DB_PATH) this.config.database.path = process.env.DB_PATH;
    }
}

module.exports = Config;