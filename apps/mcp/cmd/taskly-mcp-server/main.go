package main

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/asari194617/taskly/apps/mcp/internal/facade"
	"github.com/go-sql-driver/mysql"
)

func main() {
	probe := flag.Bool("check-ready", false, "check /readyz on the local HTTP server")
	flag.Parse()
	port := cmp.Or(os.Getenv("MCP_PORT"), "3066")
	var err error
	if *probe {
		err = checkReady(port)
	} else {
		err = serve(port)
	}
	if err != nil {
		log.Fatal(err)
	}
}

func checkReady(port string) error {
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://" + net.JoinHostPort("127.0.0.1", port) + "/readyz")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("readiness returned HTTP %d", res.StatusCode)
	}
	return nil
}

func serve(port string) error {
	cfg := mysql.NewConfig()
	cfg.Net = "tcp"
	cfg.Addr = net.JoinHostPort(cmp.Or(os.Getenv("DB_HOST"), "127.0.0.1"), cmp.Or(os.Getenv("DB_PORT"), "3306"))
	cfg.User = cmp.Or(os.Getenv("MYSQL_USER"), "root")
	cfg.Passwd = os.Getenv("MYSQL_PASSWORD")
	cfg.DBName = cmp.Or(os.Getenv("MYSQL_DATABASE"), "taskly")
	cfg.ParseTime = true
	cfg.Loc = time.Local
	cfg.Timeout = 5 * time.Second
	connector, err := mysql.NewConnector(cfg)
	if err != nil {
		return err
	}
	db := sql.OpenDB(connector)
	defer db.Close()
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(10)

	handler, err := facade.NewRemote(db, cmp.Or(os.Getenv("TASKLY_API_BASE_URL"), "http://server:8080"), os.Getenv("MCP_OAUTH_RESOURCE"), os.Getenv("AUTH_ISSUER"))
	if err != nil {
		return err
	}
	srv := http.Server{
		Addr:              net.JoinHostPort(cmp.Or(os.Getenv("MCP_HOST"), "0.0.0.0"), port),
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	shutdown := make(chan error, 1)
	go func() {
		<-ctx.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		shutdown <- srv.Shutdown(ctx)
	}()
	log.Printf("MCP HTTP service listening on %s", srv.Addr)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return <-shutdown
}
