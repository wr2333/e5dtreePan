//go:build !linux

package main

func diskFreeImpl(path string) int64 { return -1 }

func diskTotalImpl(path string) int64 { return -1 }
