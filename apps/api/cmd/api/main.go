// Command api is the TECHVERSE backend: one process serving the REST API and
// the realtime WebSocket, with the database migrations embedded.
//
//	api [serve] [-migrate]       start the server (the default command)
//	api migrate up|down|status   manage the database schema
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"techverse/apps/api/internal/platform/config"
	"techverse/apps/api/internal/platform/postgres"
	"techverse/apps/api/internal/profile"
	"techverse/apps/api/internal/progress"
	"techverse/apps/api/migrations"
)

const usage = `Usage:
  api [serve] [-migrate]       start the HTTP server (default command)
  api migrate up               apply every pending migration
  api migrate down             roll back the most recent migration
  api migrate status           list migrations and whether they are applied

Environment:
  API_ADDR         listen address              (default ":8088")
  DATABASE_URL     Postgres connection string  (default local docker-compose database)
  ALLOWED_ORIGINS  comma-separated origins for CORS and WebSocket (default "http://localhost:5173")
  LOG_LEVEL        debug, info, warn or error  (default "info")
`

// migrateTimeout bounds one migration command.
const migrateTimeout = 2 * time.Minute

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Stdout, os.Stderr, os.LookupEnv)
	stop()
	os.Exit(code)
}

// run executes one command and returns the process exit code.
func run(ctx context.Context, args []string, stdout, stderr io.Writer, lookup config.LookupFunc) int {
	command, rest := "serve", args
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		command, rest = args[0], args[1:]
	}

	var err error
	switch command {
	case "serve":
		err = runServe(ctx, rest, stdout, lookup)
	case "migrate":
		err = runMigrate(ctx, rest, stdout, lookup)
	case "help":
		fmt.Fprint(stdout, usage)
		return 0
	default:
		fmt.Fprintf(stderr, "api: unknown command %q\n\n%s", command, usage)
		return 2
	}

	var usageErr *usageError
	switch {
	case err == nil:
		return 0
	case errors.Is(err, flag.ErrHelp):
		fmt.Fprint(stdout, usage)
		return 0
	case errors.As(err, &usageErr):
		fmt.Fprintf(stderr, "api: %v\n\n%s", err, usage)
		return 2
	default:
		fmt.Fprintf(stderr, "api: %v\n", err)
		return 1
	}
}

// usageError marks a mistake on the command line.
type usageError struct {
	message string
}

func (e *usageError) Error() string { return e.message }

func runServe(ctx context.Context, args []string, stdout io.Writer, lookup config.LookupFunc) error {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	migrate := flags.Bool("migrate", false, "apply pending migrations before serving")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return err
		}
		return &usageError{message: err.Error()}
	}
	if flags.NArg() > 0 {
		return &usageError{message: fmt.Sprintf("serve: unexpected argument %q", flags.Arg(0))}
	}

	cfg, err := config.Load(lookup)
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	logger := slog.New(slog.NewJSONHandler(stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))

	if *migrate {
		applied, err := migrateUp(ctx, cfg.DatabaseURL)
		if err != nil {
			return err
		}
		for _, migration := range applied {
			logger.Info("migration applied", "name", migration.Name, "duration_ms", migration.Duration.Milliseconds())
		}
	}

	pool, err := postgres.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	application := newApp(cfg, logger, dependencies{
		profiles: profile.NewPostgresStore(pool),
		progress: progress.NewPostgresStore(pool),
		database: pool,
	}, time.Now)
	return application.run(ctx)
}

func runMigrate(ctx context.Context, args []string, stdout io.Writer, lookup config.LookupFunc) error {
	if len(args) != 1 {
		return &usageError{message: "migrate: expected exactly one of up, down or status"}
	}
	action := args[0]
	if action != "up" && action != "down" && action != "status" {
		return &usageError{message: fmt.Sprintf("migrate: unknown action %q", action)}
	}

	cfg, err := config.Load(lookup)
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, migrateTimeout)
	defer cancel()

	migrator, err := postgres.NewMigrator(cfg.DatabaseURL, migrations.FS)
	if err != nil {
		return err
	}

	err = migrateAction(ctx, migrator, action, stdout)
	return errors.Join(err, migrator.Close())
}

func migrateAction(ctx context.Context, migrator *postgres.Migrator, action string, stdout io.Writer) error {
	switch action {
	case "up":
		applied, err := migrator.Up(ctx)
		if err != nil {
			return err
		}
		if len(applied) == 0 {
			fmt.Fprintln(stdout, "no pending migrations")
		}
		for _, migration := range applied {
			fmt.Fprintf(stdout, "applied      %s (%s)\n", migration.Name, migration.Duration.Round(time.Millisecond))
		}
	case "down":
		rolledBack, ok, err := migrator.Down(ctx)
		if err != nil {
			return err
		}
		if !ok {
			fmt.Fprintln(stdout, "no migration to roll back")
			return nil
		}
		fmt.Fprintf(stdout, "rolled back  %s (%s)\n", rolledBack.Name, rolledBack.Duration.Round(time.Millisecond))
	case "status":
		statuses, err := migrator.Status(ctx)
		if err != nil {
			return err
		}
		for _, status := range statuses {
			state := "pending"
			if status.Applied {
				state = "applied " + status.AppliedAt.UTC().Format(time.RFC3339)
			}
			fmt.Fprintf(stdout, "%-28s %s\n", status.Name, state)
		}
	}
	return nil
}

func migrateUp(ctx context.Context, databaseURL string) ([]postgres.Migration, error) {
	ctx, cancel := context.WithTimeout(ctx, migrateTimeout)
	defer cancel()

	migrator, err := postgres.NewMigrator(databaseURL, migrations.FS)
	if err != nil {
		return nil, err
	}
	applied, err := migrator.Up(ctx)
	return applied, errors.Join(err, migrator.Close())
}
