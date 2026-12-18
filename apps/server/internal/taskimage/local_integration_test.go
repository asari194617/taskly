package taskimage

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"io"
	"math/rand/v2"
	"net/http"
	"os"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// Run against cf dev (or the local Compose overlay), never a remote bucket.
func TestLocalImageOptimization(t *testing.T) {
	if os.Getenv("TASK_IMAGE_TEST_LOCAL") != "1" {
		t.Skip("requires local image worker on port 8788")
	}
	t.Setenv("R2_ENDPOINT", "http://127.0.0.1:8788/cdn-cgi/local/r2/s3")
	t.Setenv("R2_BUCKET", "taskly-task-images-local")
	t.Setenv("R2_ACCESS_KEY_ID", "taskly-local-access-key")
	t.Setenv("R2_SECRET_ACCESS_KEY", "taskly-local-secret-key")
	t.Setenv("TASK_IMAGE_OPTIMIZATION_ENABLED", "1")
	t.Setenv("TASK_IMAGE_CDN_URL", "http://127.0.0.1:8788/task-image-cdn")
	t.Setenv("TASK_IMAGE_CDN_SECRET", "taskly-local-image-cdn-secret-only")
	service, err := NewFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	// An oversized landscape photograph-style test image, generated locally.
	img := image.NewRGBA(image.Rect(0, 0, 2400, 1200))
	rng := rand.New(rand.NewPCG(1, 2))
	for y := 0; y < 1200; y++ {
		for x := 0; x < 2400; x++ {
			img.SetRGBA(x, y, color.RGBA{uint8(rng.Uint32()), uint8(rng.Uint32()), uint8(rng.Uint32()), 255})
		}
	}
	var source bytes.Buffer
	if err := png.Encode(&source, img); err != nil {
		t.Fatal(err)
	}
	originalSize := source.Len()
	upload, err := service.PresignUpload(ctx, 42, "image/png", int64(originalSize))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		for _, key := range []string{upload.Key, stagingKey(upload.Key), failureKey(upload.Key)} {
			_, _ = service.client.DeleteObject(context.Background(), &s3.DeleteObjectInput{Bucket: aws.String(service.bucket), Key: aws.String(key)})
		}
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, upload.URL, &source)
	if err != nil {
		t.Fatal(err)
	}
	for name, value := range upload.Headers {
		req.Header.Set(name, value)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("PUT: %d: %s", resp.StatusCode, body)
	}
	if err := service.ValidateUploaded(ctx, 42, upload.Key); err == nil {
		t.Fatal("original must not be attachable")
	}
	for {
		status, err := service.UploadStatus(ctx, 42, upload.Key)
		if err != nil {
			t.Fatal(err)
		}
		if status == "ready" {
			break
		}
		if status == "failed" {
			t.Fatal("optimization failed")
		}
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-time.After(time.Second):
		}
	}
	if err := service.ValidateUploaded(ctx, 42, upload.Key); err != nil {
		t.Fatal(err)
	}
	// The optimization can publish just before replacing the original with a marker.
	for {
		marker, err := service.client.HeadObject(ctx, &s3.HeadObjectInput{Bucket: aws.String(service.bucket), Key: aws.String(stagingKey(upload.Key))})
		if err == nil && marker.ContentLength != nil && *marker.ContentLength == 0 && marker.Metadata["processed"] == "1" {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal("original bytes were not removed")
		case <-time.After(100 * time.Millisecond):
		}
	}
	cdnURL, err := service.PresignView(ctx, upload.Key)
	if err != nil {
		t.Fatal(err)
	}
	cdnReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, cdnURL, nil)
	cdnResp, err := http.DefaultClient.Do(cdnReq)
	if err != nil {
		t.Fatal(err)
	}
	defer cdnResp.Body.Close()
	optimized, err := io.ReadAll(cdnResp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if cdnResp.StatusCode != 200 || cdnResp.Header.Get("Content-Type") != "image/webp" || len(optimized) < 12 || string(optimized[8:12]) != "WEBP" || len(optimized) >= originalSize {
		t.Fatalf("expected smaller WebP: status=%d, original=%d optimized=%d, type=%s", cdnResp.StatusCode, originalSize, len(optimized), cdnResp.Header.Get("Content-Type"))
	}
	t.Logf("PNG %d bytes -> WebP %d bytes", originalSize, len(optimized))
	if err := service.Delete(ctx, upload.Key); err != nil {
		t.Fatal(err)
	}
	cdnResp, err = http.DefaultClient.Do(cdnReq)
	if err != nil {
		t.Fatal(err)
	}
	defer cdnResp.Body.Close()
	if cdnResp.StatusCode != 404 {
		t.Fatalf("deleted CDN image returned %d", cdnResp.StatusCode)
	}
}
