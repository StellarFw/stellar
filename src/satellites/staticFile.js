import fs from "fs";
import path from "path";
import Mime from "mime";

/**
 * Class to manage the static files.
 */
class StaticFile {
	/**
	 * API object reference.
	 *
	 * @type {null}
	 */
	api = null;

	/**
	 * Search locations.
	 *
	 * @type {Array}
	 */
	searchLocations = [];

	/**
	 * Create a new instance of this class.
	 *
	 * @param api API object reference.
	 */
	constructor(api) {
		this.api = api;
	}

	/**
	 * Get the public path.
	 *
	 * @param connection  Client connection object.
	 * @param counter
	 * @returns {*}
	 */
	searchPath(connection, counter = 0) {
		if (this.searchLocations.length === 0 || counter >= this.searchLocations.length) {
			return null;
		} else {
			return this.searchLocations[counter];
		}
	}

	/**
	 * Get the content of a file by the 'connection.params.file' var.
	 *
	 * @param connection  Client connection object.
	 * @param callback    Callback function.
	 * @param counter
	 */
	async get(connection, callback, counter = 0) {
		const searchPath = this.searchPath(connection, counter);
		const requestedFile = connection.params.file;

		// the file must be a non-empty string without NUL bytes, `file` can be filled
		// from user input (URL, query string, websocket or tcp message)
		if (!requestedFile || typeof requestedFile !== "string" || requestedFile.includes("\0")) {
			return this.respondFileNotFound(connection, this.api.config.errors.fileNotProvided(connection), callback);
		}

		// no more locations to look for the file
		if (!searchPath) {
			return this.respondFileNotFound(connection, this.api.config.errors.fileNotFound(connection), callback);
		}

		// Resolve the requested file (absolute or relative) to a normalized absolute
		// path, this removes any '..' segment before the containment check.
		const root = path.resolve(searchPath);
		const file = path.resolve(root, requestedFile);

		// The file must be the search location itself or live inside of it.
		const relative = path.relative(root, file);
		const isOutsideRoot = relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);

		if (isOutsideRoot) {
			return this.get(connection, callback, counter + 1);
		}

		this.checkExistence(file, async (exists, truePath) => {
			if (exists) {
				const {
					connection: connectionObj,
					fileStream,
					mime,
					length,
					lastModified,
					error,
				} = await this.sendFile(truePath, connection);
				if (callback) {
					callback(connectionObj, error, fileStream, mime, length, lastModified);
				}
			} else {
				this.get(connection, callback, counter + 1);
			}
		});
	}

	/**
	 * Report a file not found to the caller.
	 *
	 * @param connection    Client connection object.
	 * @param errorMessage  Error message to send.
	 * @param callback      Callback function.
	 */
	respondFileNotFound(connection, errorMessage, callback) {
		const { connection: connectionObj, error, mime, length } = this.sendFileNotFound(connection, errorMessage);

		if (callback) {
			callback(connectionObj, error, undefined, mime, length, undefined);
		}
	}

	/**
	 * Send a file to the client.
	 *
	 * @param file
	 * @param connection
	 */
	async sendFile(file, connection) {
		let lastModified;

		try {
			const stats = await this.api.utils.stats(file);
			const mime = Mime.getType(file);
			const length = stats.size;
			const start = new Date().getTime();
			lastModified = stats.mtime;

			const fileStream = fs.createReadStream(file);
			this.fileLogger(fileStream, connection, start, file, length);

			// wait until the file is open; reject if it can't be opened (e.g. EACCES)
			await new Promise((resolve, reject) => {
				fileStream.once("open", resolve);
				fileStream.once("error", reject);
			});
			return {
				connection,
				fileStream,
				mime,
				length,
				lastModified,
			};
		} catch (error) {
			return this.sendFileNotFound(connection, this.api.config.errors.fileReadError(connection, String(error)));
		}
	}

	/**
	 * Send a file not found error to the client.
	 *
	 * @param connection    Client connection object.
	 * @param errorMessage  Error message to send.
	 * @param callback      Callback function.
	 */
	sendFileNotFound(connection, errorMessage) {
		connection.error = new Error(errorMessage);

		this.logRequest("{404: not found}", connection, null, null, false);

		return {
			connection,
			error: this.api.config.errors.fileNotFound(connection),
			mime: "text/html",
			length: this.api.config.errors.fileNotFound(connection).length,
		};
	}

	/**
	 * Check the existence of a file.
	 *
	 * @param file
	 * @param callback
	 */
	checkExistence(file, callback) {
		fs.stat(file, (error, stats) => {
			// if exists an error execute the callback
			// function and return
			if (error) {
				return callback(false, file);
			}

			if (stats.isDirectory()) {
				let indexPath = `${file}/${this.api.config.general.directoryFileType}`;
				this.checkExistence(indexPath, callback);
			} else if (stats.isSymbolicLink()) {
				fs.readlink(file, (error, truePath) => {
					if (error) {
						callback(false, file);
					} else {
						truePath = path.normalize(truePath);
						this.checkExistence(truePath, callback);
					}
				});
			} else if (stats.isFile()) {
				callback(true, file);
			} else {
				callback(false, file);
			}
		});
	}

	/**
	 * Log a file request.
	 */
	fileLogger(fileStream, connection, start, file, length) {
		fileStream.on("end", () => {
			const duration = new Date().getTime() - start;
			this.logRequest(file, connection, length, duration, true);
		});

		// never throw from a stream event handler, that would be an uncaught exception
		fileStream.on("error", (error) => {
			this.api.log(`[ file @ ${connection.type}] error reading file`, "warning", {
				to: connection.remoteIP,
				file: file,
				error: String(error),
			});
		});
	}

	/**
	 * Log file requests.
	 *
	 * @param file
	 * @param connection
	 * @param length
	 * @param duration
	 * @param success
	 */
	logRequest(file, connection, length, duration, success) {
		this.api.log(`[ file @ ${connection.type}]`, "debug", {
			to: connection.remoteIP,
			file: file,
			size: length,
			duration: duration,
			success: success,
		});
	}
}

export default class {
	/**
	 * Satellite load priority.
	 *
	 * @type {number}
	 */
	loadPriority = 510;

	/**
	 * Satellite load function.
	 *
	 * @param api   API reference object.
	 */
	async load(api) {
		// put static file methods available on the API object
		api.staticFile = new StaticFile(api);

		// load in the explicit public paths first
		if (api.config.general.paths !== undefined) {
			api.staticFile.searchLocations.push(path.normalize(api.config.general.paths.public));
		}
	}
}
