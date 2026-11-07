package main

import "testing"

func TestResolveAddr(t *testing.T) {
	cases := []struct {
		name     string
		flagAddr string
		env      string
		want     string
	}{
		{"默认端口", "", "", "127.0.0.1:4001"},
		{"环境变量优先于默认值", "", "127.0.0.1:5001", "127.0.0.1:5001"},
		{"命令行参数优先于环境变量", "127.0.0.1:6001", "127.0.0.1:5001", "127.0.0.1:6001"},
	}
	for _, c := range cases {
		t.Setenv("E5DTREEPAN_ADDR", c.env)
		if got := resolveAddr(c.flagAddr); got != c.want {
			t.Errorf("%s: resolveAddr(%q) = %q, want %q", c.name, c.flagAddr, got, c.want)
		}
	}
}
